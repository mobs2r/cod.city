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

int codtendo_zombie_run(CPUState* state, u32 blocks);

extern unsigned dolrecomp_call_depth;
static CPUState game_cpu;
static int initialized = 0;
static uint32_t performance_register_writes = 0;
static uint32_t hid0_register = 0x0011C664u;
static uint32_t l2cr_register = 0;
static uint32_t wpar_register = 0;
static CodtendoWiiBus wii_bus;
static CodtendoWiiCpu wii_cpu;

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
    /* Values established by the original main DOL at 0x8000654C-0x80006558. */
    game_cpu.gpr[2] = 0x802459C0u;
    game_cpu.gpr[13] = 0x80244680u;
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
}

CODTENDO_EXPORT uint32_t codtendo_get_pc(void) {
    return game_cpu.pc;
}

CODTENDO_EXPORT uint32_t codtendo_get_exception(void) {
    return game_cpu.exception;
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

CODTENDO_EXPORT int codtendo_step(uint32_t block_budget) {
    if (!initialized) return -2;
    if (game_cpu.pc < 0x80800130u || game_cpu.pc >= 0x80D115E8u) return 0;
    const int running = codtendo_zombie_run(&game_cpu, block_budget ? block_budget : 1u);
    if (game_cpu.exception) return -1;
    return running ? 1 : 0;
}

CODTENDO_EXPORT void codtendo_shutdown(void) {
    if (!initialized) return;
    cpu_free(&game_cpu);
    memset(&game_cpu, 0, sizeof(game_cpu));
    dolrecomp_call_depth = 0;
    performance_register_writes = 0;
    hid0_register = 0x0011C664u;
    l2cr_register = 0;
    wpar_register = 0;
    codtendo_wii_bus_reset(&wii_bus);
    codtendo_wii_cpu_reset(&wii_cpu);
    initialized = 0;
}
