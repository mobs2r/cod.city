#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "cpu/cpu.h"
#include "wii_platform_bus.h"
#include "wii_platform_cpu.h"

#ifdef __EMSCRIPTEN__
#include <emscripten/emscripten.h>
#define CODTENDO_EXPORT EMSCRIPTEN_KEEPALIVE
#else
#define CODTENDO_EXPORT __attribute__((used, visibility("default")))
#endif

#ifndef CODTENDO_R2
#define CODTENDO_R2 0x802459C0u
#endif

#ifndef CODTENDO_R13
#define CODTENDO_R13 0x80244680u
#endif

/* DVD platform boundaries in the title's main.dol. Defaults are the Black
   Ops (SC7E52) addresses; another title's subset passes its mapped addresses
   (tools/match-rel-addresses.mjs DOL->DOL) as -D defines, which also enables
   the boundary for a title whose r2 differs. */
#ifndef CODTENDO_DVD_MOUNT
#define CODTENDO_DVD_MOUNT 0x800C9B40u
#endif
#ifndef CODTENDO_DVD_READ_ASYNC
#define CODTENDO_DVD_READ_ASYNC 0x800C96B0u
#endif
#ifndef CODTENDO_DVD_READ_SYNC
#define CODTENDO_DVD_READ_SYNC 0x800C97A0u
#endif
#ifndef CODTENDO_DVD_LOW_READ
#define CODTENDO_DVD_LOW_READ 0x800CDAD0u
#endif
/* DVD SDK globals (r13-relative): offset shift and mounted flag. */
#ifndef CODTENDO_DVD_SHIFT_GLOBAL
#define CODTENDO_DVD_SHIFT_GLOBAL (CODTENDO_R13 - 29000u)
#endif
#ifndef CODTENDO_DVD_MOUNT_FLAG
#define CODTENDO_DVD_MOUNT_FLAG (CODTENDO_R13 - 28996u)
#endif
#ifndef CODTENDO_DVD_TITLE
#define CODTENDO_DVD_TITLE (CODTENDO_R2 == 0x802459C0u)
#endif
/* OSInitSystemCall's cache-barrier stub in main.dol (copied to 0xC00):
   Black Ops 0x800B4730; another title passes its own (same instructions). */
#ifndef CODTENDO_SYSCALL_STUB
#define CODTENDO_SYSCALL_STUB 0x800B4730u
#endif
/* Largest accepted file table (Black Ops: 11.7 KB; WaW passes 256 KiB). */
#ifndef CODTENDO_FST_MAX
#define CODTENDO_FST_MAX 65536u
#endif

typedef void (*DolRecompFunction)(CPUState*);
DolRecompFunction codtendo_lookup_original(u32 address);

extern unsigned dolrecomp_call_depth;
static CPUState game_cpu;
static int initialized = 0;
static uint32_t dispatch_count = 0;
static uint32_t missing_address = 0;
static uint32_t last_dispatch_address = 0;
static uint32_t performance_register_writes = 0;
static uint32_t hid0_register = 0x0011C664u;
static uint32_t l2cr_register = 0;
static uint32_t wpar_register = 0;
static CodtendoWiiBus wii_bus;
static CodtendoWiiCpu wii_cpu;
static u32 db_source, db_length, db_cursor, db_reads, db_error;
static int db_enabled;
static u8* db_owned_input;
static u32 dvd_fst, dvd_fst_bytes, dvd_error;
typedef struct { u32 entry, start, bytes; u8* data; } CodtendoDvdFile;
static CodtendoDvdFile dvd_files[64];
static u32 dvd_file_count, dvd_reads, dvd_callback_depth;
static u32 dvd_callback_return[16];
#define CODTENDO_DVD_CALLBACK_RETURN 0xFFFFFFF0u

static u32 dvd_u32(const u8* bytes) {
    return ((u32)bytes[0] << 24) | ((u32)bytes[1] << 16) | ((u32)bytes[2] << 8) | bytes[3];
}
static void dvd_put32(u8* bytes, u32 value) {
    bytes[0] = value >> 24; bytes[1] = value >> 16; bytes[2] = value >> 8; bytes[3] = value;
}
static void dvd_release_files(void) {
    for (u32 i = 0; i < dvd_file_count; i++) free(dvd_files[i].data);
    memset(dvd_files, 0, sizeof(dvd_files));
    dvd_file_count = dvd_reads = dvd_callback_depth = 0;
}

/* Host file/decompression and DVD platform boundaries only. Allocation,
   fixups, handle pools and asset loaders remain translated retail code. */
static u8* db_ram_span(CPUState* cpu, u32 address, u32 length) {
    u32 offset;
    if (address >= 0x80000000u && address < 0x81800000u) {
        offset = address - 0x80000000u;
        if (offset <= cpu->ram_size && length <= cpu->ram_size - offset) return cpu->ram + offset;
    }
    if (address >= 0x90000000u && address < 0x94000000u) {
        offset = address - 0x90000000u;
        if (offset <= cpu->mem2_size && length <= cpu->mem2_size - offset) return cpu->mem2 + offset;
    }
    return NULL;
}

CODTENDO_EXPORT int codtendo_dvd_mount(u32 address, u32 length) {
    u8* fst = initialized ? db_ram_span(&game_cpu, address, length) : NULL;
    if (!fst || length < 12 || length > CODTENDO_FST_MAX || fst[0] != 1) return 0;
    u32 entries = ((u32)fst[8] << 24) | ((u32)fst[9] << 16) | ((u32)fst[10] << 8) | fst[11];
    if (!entries || entries > length / 12) return 0;
    dvd_release_files();
    dvd_fst = address; dvd_fst_bytes = length; dvd_error = 0;
    return 1;
}

CODTENDO_EXPORT u32 codtendo_dvd_get_error(void) { return dvd_error; }
CODTENDO_EXPORT u32 codtendo_dvd_get_reads(void) { return dvd_reads; }

/* The host supplies verified, locally extracted file bytes. Resolve identities
   using the ORIGINAL mounted FST and native DVD offset shift, not a guessed
   filename table. No synthetic EOF padding or reads from unmounted files. */
CODTENDO_EXPORT uintptr_t codtendo_dvd_allocate_file(u32 entry, u32 length) {
    u8* fst = initialized ? db_ram_span(&game_cpu, dvd_fst, dvd_fst_bytes) : NULL;
    u8* shift_bytes = initialized ? db_ram_span(&game_cpu, CODTENDO_DVD_SHIFT_GLOBAL, 4) : NULL;
    if (!fst || !shift_bytes || !entry || entry >= dvd_u32(fst + 8) || !length || length > 32u * 1024u * 1024u) return 0;
    const u8* record = fst + entry * 12u;
    u32 shift = dvd_u32(shift_bytes);
    if (record[0] || shift > 2u || dvd_u32(record + 8) != length || dvd_callback_depth) return 0;
    u32 slot = 0;
    while (slot < dvd_file_count && dvd_files[slot].entry != entry) slot++;
    if (slot == 64u) return 0;
    u8* data = malloc(length);
    if (!data) return 0;
    if (slot < dvd_file_count) free(dvd_files[slot].data); else dvd_file_count++;
    dvd_files[slot] = (CodtendoDvdFile){ entry, dvd_u32(record + 4) >> shift, length, data };
    return (uintptr_t)data;
}

int codtendo_dvd_boundary(CPUState* cpu, u32 address) {
    if (!dvd_fst || !(CODTENDO_DVD_TITLE)) return 0;
    if (address == CODTENDO_DVD_MOUNT) {
        // The host has mounted the original extracted FST, not a physical IOS
        // disc device. Unmounted reads still fail closed. Mounted reads below
        // use exact local bytes at the physical DVD-service boundary.
        u8* flag = db_ram_span(cpu, CODTENDO_DVD_MOUNT_FLAG, 4);
        if (!flag || !db_ram_span(cpu, dvd_fst, dvd_fst_bytes)) dvd_error = 1;
        else { flag[0] = flag[1] = flag[2] = 0; flag[3] = 1; cpu->pc = cpu->lr; return 1; }
    } else if (dvd_file_count && (address == CODTENDO_DVD_READ_ASYNC || address == CODTENDO_DVD_READ_SYNC)) {
        // Keep ORIGINAL DVDReadAsync/DVDReadSync validation, callback wrapper,
        // transfer-result handling and original OS wakeup routines.
        return 0;
    } else if (dvd_file_count && address == CODTENDO_DVD_LOW_READ) {
        u32 block_address = cpu->gpr[3], destination_address = cpu->gpr[4], length = cpu->gpr[5];
        u32 absolute_words = cpu->gpr[6], callback = cpu->gpr[7];
        u8* block = db_ram_span(cpu, block_address, 60);
        u8* destination = db_ram_span(cpu, destination_address, length);
        CodtendoDvdFile* file = NULL;
        if (!block_address || !destination_address || !block || !destination || !length || (destination_address & 31u) || (length & 31u) || dvd_callback_depth == 16u) dvd_error = 3;
        else {
            u32 file_start = dvd_u32(block + 48), file_length = dvd_u32(block + 52);
            for (u32 i = 0; i < dvd_file_count; i++) {
                if (dvd_files[i].start == file_start && dvd_files[i].bytes == file_length) { file = &dvd_files[i]; break; }
            }
            u64 offset = absolute_words >= file_start ? (u64)(absolute_words - file_start) * 4u : UINT64_MAX;
            if (!file || offset > file->bytes || length > file->bytes - offset || (callback && !codtendo_lookup_original(callback))) dvd_error = 4;
            else {
                memcpy(destination, file->data + offset, length);
                dvd_put32(block + 8, 1); dvd_put32(block + 12, 0);
                dvd_put32(block + 16, absolute_words); dvd_put32(block + 20, length);
                dvd_put32(block + 24, destination_address); dvd_put32(block + 28, length);
                dvd_put32(block + 32, length); dvd_put32(block + 40, callback);
                dvd_reads++;
                if (callback) {
                    dvd_callback_return[dvd_callback_depth++] = cpu->lr;
                    cpu->gpr[3] = length; cpu->gpr[4] = block_address;
                    cpu->lr = CODTENDO_DVD_CALLBACK_RETURN; cpu->pc = callback;
                } else { cpu->gpr[3] = 1; cpu->pc = cpu->lr; }
                return 1;
            }
        }
    } else {
        dvd_error = 2; // Never silently succeed, zero-fill, or issue hardware I/O.
    }
    cpu->exception |= PPC_EXC_DSI; cpu->srr0 = address;
    return 1;
}

int codtendo_db_input_boundary(CPUState* cpu) {
    u32 size;
    u8 *source, *destination;
    if (!db_enabled) return 0;
    size = cpu->gpr[4];
    if (db_cursor > db_length || size > db_length - db_cursor) {
        db_error = 1;
    } else {
        source = db_owned_input ? db_owned_input + db_cursor : db_ram_span(cpu, db_source + db_cursor, size);
        destination = db_ram_span(cpu, cpu->gpr[3], size);
        if (!source || !destination) db_error = 2;
        else {
            memmove(destination, source, size);
            db_cursor += size;
            db_reads++;
        }
    }
    if (db_error) {
        cpu->exception |= PPC_EXC_DSI;
        cpu->srr0 = 0x808C516Cu;
    } else cpu->pc = cpu->lr;
    return 1;
}

static u64 browser_external_read(CPUState* cpu, u32 address, u8 size) {
    (void)cpu;
    return codtendo_wii_bus_read(&wii_bus, address, size);
}

static void browser_external_write(CPUState* cpu, u32 address, u64 value, u8 size) {
    (void)cpu;
    codtendo_wii_bus_write(&wii_bus, address, value, size);
}

static void browser_instruction_fallback(CPUState* cpu, u32 raw, u32 cia) {
    if (codtendo_wii_cpu_instruction(&wii_cpu, cpu, raw, cia)) return;
    switch (raw) {
    case 0x7C70FAA6u: /* mfhid0 r3 */
        cpu->gpr[3] = hid0_register;
        cpu->pc = cia + 4u;
        return;
    case 0x7C70FBA6u: /* mthid0 r3 */
        hid0_register = cpu->gpr[3];
        cpu->pc = cia + 4u;
        return;
    case 0x7C79FAA6u: /* mfl2cr r3 */
        cpu->gpr[3] = l2cr_register;
        cpu->pc = cia + 4u;
        return;
    case 0x7C79FBA6u: /* mtl2cr r3 */
        l2cr_register = cpu->gpr[3];
        cpu->pc = cia + 4u;
        return;
    case 0x7C79E2A6u: /* mfwpar r3 */
        cpu->gpr[3] = wpar_register;
        cpu->pc = cia + 4u;
        return;
    case 0x7C79E3A6u: /* mtwpar r3 */
        wpar_register = cpu->gpr[3];
        cpu->pc = cia + 4u;
        return;
    case 0x7C0018ACu: /* dcbf 0,r3; WebAssembly memory is already coherent */
    case 0x7C001BACu: /* dcbi 0,r3; no separate browser data cache */
    case 0x7C001FACu: /* icbi 0,r3; translated code does not use a guest I-cache */
        cpu->pc = cia + 4u;
        return;
    case 0x7C78EBA6u: /* mtmmcr0 r3 */
    case 0x7C7CEBA6u: /* mtmmcr1 r3 */
    case 0x7C79EBA6u: /* mtpmc1 r3 */
    case 0x7C7AEBA6u: /* mtpmc2 r3 */
    case 0x7C7DEBA6u: /* mtpmc3 r3 */
    case 0x7C7EEBA6u: /* mtpmc4 r3 */
    case 0x7C73FBA6u: /* mtspr 1011 (Broadway HID4), host-only CPU control */
        performance_register_writes++;
        cpu->pc = cia + 4u;
        return;
    default:
        ppc_program_exception(cpu, PPC_PROGRAM_ILLEGAL, cia);
        return;
    }
}

CODTENDO_EXPORT int codtendo_init(void) {
    if (initialized) return 1;
    memset(&game_cpu, 0, sizeof(game_cpu));
    codtendo_wii_cpu_reset(&wii_cpu);
    if (!cpu_init(&game_cpu)) return 0;
    if (!cpu_alloc_mem2(&game_cpu, WII_MEM2_SIZE)) {
        cpu_free(&game_cpu);
        return 0;
    }
    cpu_reset(&game_cpu);
    game_cpu.instruction_fallback = browser_instruction_fallback;
    game_cpu.external_read = browser_external_read;
    game_cpu.external_write = browser_external_write;
    game_cpu.msr |= 0x00002000u;
    game_cpu.gpr[1] = 0x817FF000u;
    /* Values established by the selected title's original main DOL startup. */
    game_cpu.gpr[2] = CODTENDO_R2;
    game_cpu.gpr[13] = CODTENDO_R13;
    initialized = 1;
    return 1;
}

CODTENDO_EXPORT uintptr_t codtendo_mem1_pointer(void) {
    return initialized ? (uintptr_t)game_cpu.ram : 0;
}

CODTENDO_EXPORT uintptr_t codtendo_mem2_pointer(void) {
    return initialized ? (uintptr_t)game_cpu.mem2 : 0;
}

CODTENDO_EXPORT uint32_t codtendo_mem1_size(void) {
    return initialized ? game_cpu.ram_size : 0;
}

CODTENDO_EXPORT uint32_t codtendo_mem2_size(void) {
    return initialized ? game_cpu.mem2_size : 0;
}

CODTENDO_EXPORT void codtendo_set_pc(uint32_t address) {
    game_cpu.pc = address;
    missing_address = 0;
}

/* Isolated retail-routine harness. These set ABI registers only; they must
   never be used to substitute guessed gameplay results for translated code. */
CODTENDO_EXPORT void codtendo_set_gpr(uint32_t index, uint32_t value) {
    if (index < 32u) game_cpu.gpr[index] = value;
}

CODTENDO_EXPORT uint32_t codtendo_get_gpr(uint32_t index) {
    return index < 32u ? game_cpu.gpr[index] : 0;
}

CODTENDO_EXPORT int codtendo_db_set_input(uint32_t address, uint32_t length) {
    db_enabled = 0;
    free(db_owned_input); db_owned_input = NULL;
    dvd_release_files();
    dvd_fst = dvd_fst_bytes = dvd_error = 0;
    if (!initialized || !db_ram_span(&game_cpu, address, length)) return 0;
    db_source = address; db_length = length; db_cursor = db_reads = db_error = 0;
    db_enabled = 1;
    return 1;
}
CODTENDO_EXPORT uintptr_t codtendo_db_allocate_input(uint32_t length) {
    db_enabled = 0;
    free(db_owned_input); db_owned_input = NULL;
    if (!initialized || length == 0 || length > 32u * 1024u * 1024u) return 0;
    db_owned_input = (u8*)malloc(length);
    if (!db_owned_input) return 0;
    db_source = 0; db_length = length; db_cursor = db_reads = db_error = 0;
    db_enabled = 1;
    return (uintptr_t)db_owned_input;
}
CODTENDO_EXPORT uint32_t codtendo_db_get_cursor(void) { return db_cursor; }
CODTENDO_EXPORT uint32_t codtendo_db_get_reads(void) { return db_reads; }
CODTENDO_EXPORT uint32_t codtendo_db_get_error(void) { return db_error; }
CODTENDO_EXPORT void codtendo_db_disable_input(void) { db_enabled = 0; }

CODTENDO_EXPORT void codtendo_set_fpr(uint32_t index, double value) {
    if (index < 32u) game_cpu.fpr[index] = value;
}

CODTENDO_EXPORT void codtendo_set_gqr(uint32_t index, uint32_t value) {
    if (index < 8u) game_cpu.gqr[index] = value;
}

CODTENDO_EXPORT void codtendo_set_lr(uint32_t value) {
    game_cpu.lr = value;
}

CODTENDO_EXPORT uint32_t codtendo_get_pc(void) {
    return game_cpu.pc;
}

CODTENDO_EXPORT uint32_t codtendo_get_exception(void) {
    return game_cpu.exception;
}

CODTENDO_EXPORT uint32_t codtendo_get_srr0(void) {
    return game_cpu.srr0;
}

CODTENDO_EXPORT uint32_t codtendo_get_program_exception(void) {
    return game_cpu.program_exception;
}

CODTENDO_EXPORT uint32_t codtendo_get_dispatch_count(void) {
    return dispatch_count;
}

CODTENDO_EXPORT uint32_t codtendo_get_missing_address(void) {
    return missing_address;
}

CODTENDO_EXPORT uint32_t codtendo_get_last_dispatch_address(void) {
    return last_dispatch_address;
}

CODTENDO_EXPORT uint32_t codtendo_get_performance_register_writes(void) {
    return wii_cpu.performance_register_writes;
}

CODTENDO_EXPORT uint32_t codtendo_get_mmio_reads(void) {
    return wii_bus.reads;
}

CODTENDO_EXPORT uint32_t codtendo_get_mmio_writes(void) {
    return wii_bus.writes;
}

CODTENDO_EXPORT uint32_t codtendo_get_last_mmio_read(void) {
    return wii_bus.last_read_address;
}

CODTENDO_EXPORT int codtendo_step(void) {
    DolRecompFunction function;
    if (!initialized) return -2;
    if (game_cpu.pc == CODTENDO_DVD_CALLBACK_RETURN && dvd_callback_depth) {
        // Return from the actual translated callback to its original DVD
        // caller. This sentinel is host control flow, never a guest instruction.
        game_cpu.lr = dvd_callback_return[--dvd_callback_depth];
        game_cpu.pc = game_cpu.lr; game_cpu.gpr[3] = 1;
        dispatch_count++;
        return game_cpu.exception ? -1 : 1;
    }
    function = codtendo_lookup_original(game_cpu.pc);
    if (!function) {
        missing_address = game_cpu.pc;
        return 0;
    }
    last_dispatch_address = game_cpu.pc;
    game_cpu.downcount = 0;
    function(&game_cpu);
    dispatch_count++;
    /* OSInitSystemCall copies the retail cache-barrier vector to low RAM.
       Static recompilation dispatches that exact installed vector at its
       original translated address. Execute the real HID0/sync/rfi handler;
       do not swallow arbitrary system calls or guest exceptions. */
    if ((CODTENDO_DVD_TITLE) && game_cpu.exception == PPC_EXC_SYSTEM_CALL &&
        game_cpu.pc == PPC_VECTOR_SYSTEM_CALL &&
        mem_read32(&game_cpu, 0x80000C00u) == 0x7D30FAA6u &&
        memcmp(game_cpu.ram + 0xC00u, game_cpu.ram + (CODTENDO_SYSCALL_STUB - 0x80000000u), 28u) == 0) {
        game_cpu.exception = 0;
        game_cpu.pc = CODTENDO_SYSCALL_STUB;
    }
    if (game_cpu.exception) return -1;
    return 1;
}

CODTENDO_EXPORT void codtendo_shutdown(void) {
    if (!initialized) return;
    db_enabled = 0;
    free(db_owned_input); db_owned_input = NULL;
    dvd_release_files(); dvd_fst = dvd_fst_bytes = dvd_error = 0;
    cpu_free(&game_cpu);
    memset(&game_cpu, 0, sizeof(game_cpu));
    dolrecomp_call_depth = 0;
    dispatch_count = 0;
    missing_address = 0;
    last_dispatch_address = 0;
    performance_register_writes = 0;
    hid0_register = 0x0011C664u;
    l2cr_register = 0;
    wpar_register = 0;
    codtendo_wii_bus_reset(&wii_bus);
    codtendo_wii_cpu_reset(&wii_cpu);
    initialized = 0;
}
