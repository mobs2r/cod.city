#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "cpu/cpu.h"
#include "wii_platform_bus.h"
#include "wii_platform_cpu.h"

typedef void (*DolRecompFunction)(CPUState*);
DolRecompFunction codtendo_lookup_original(u32 address);
void codtendo_dump_trace(FILE* file);

static uint32_t hid0_register = 0x0011C664u;
static uint32_t l2cr_register = 0;
static uint32_t wpar_register = 0;
static CodtendoWiiBus wii_bus;
static CodtendoWiiCpu wii_cpu;

static u64 trace_external_read(CPUState* cpu, u32 address, u8 size) {
    (void)cpu;
    return codtendo_wii_bus_read(&wii_bus, address, size);
}

static void trace_external_write(CPUState* cpu, u32 address, u64 value, u8 size) {
    (void)cpu;
    codtendo_wii_bus_write(&wii_bus, address, value, size);
}

static void trace_instruction_fallback(CPUState* cpu, u32 raw, u32 cia) {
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
    case 0x7C0018ACu: /* dcbf 0,r3 */
    case 0x7C001BACu: /* dcbi 0,r3 */
    case 0x7C001FACu: /* icbi 0,r3 */
        cpu->pc = cia + 4u;
        return;
    case 0x7C78EBA6u: /* mtmmcr0 r3: performance counter setup */
    case 0x7C7CEBA6u: /* mtmmcr1 r3 */
    case 0x7C79EBA6u: /* mtpmc1 r3 */
    case 0x7C7AEBA6u: /* mtpmc2 r3 */
    case 0x7C7DEBA6u: /* mtpmc3 r3 */
    case 0x7C7EEBA6u: /* mtpmc4 r3 */
    case 0x7C73FBA6u: /* mtspr 1011 (Broadway HID4) */
        cpu->pc = cia + 4u;
        return;
    default:
        fprintf(stderr, "unhandled instruction 0x%08X at 0x%08X\n", raw, cia);
        ppc_program_exception(cpu, PPC_PROGRAM_ILLEGAL, cia);
        return;
    }
}

int main(int argc, char** argv) {
    if (argc < 3) {
        fprintf(stderr, "usage: kino-trace mem1.bin trace.csv\n");
        return 2;
    }
    CPUState cpu;
    memset(&cpu, 0, sizeof(cpu));
    codtendo_wii_cpu_reset(&wii_cpu);
    if (!cpu_init(&cpu)) return 3;
    cpu_reset(&cpu);
    cpu.instruction_fallback = trace_instruction_fallback;
    cpu.external_read = trace_external_read;
    cpu.external_write = trace_external_write;
    FILE* memory = fopen(argv[1], "rb");
    if (!memory) return 4;
    size_t loaded = fread(cpu.ram, 1, cpu.ram_size, memory);
    fclose(memory);
    if (loaded != cpu.ram_size) return 5;
    cpu.msr |= 0x00002000u;
    cpu.gpr[1] = 0x817FF000u;
    cpu.gpr[2] = 0x802459C0u;
    cpu.gpr[13] = 0x80244680u;
    cpu.gpr[3] = 0;
    cpu.gpr[4] = 0;
    cpu.pc = 0x80ADD778u;
    u32 missing = 0;
    unsigned long long dispatches = 0;
    const unsigned long long limit = 10000000ull;
    while (dispatches < limit && !cpu.exception) {
        DolRecompFunction function = codtendo_lookup_original(cpu.pc);
        if (!function) {
            missing = cpu.pc;
            break;
        }
        cpu.downcount = 0;
        function(&cpu);
        dispatches++;
    }
    FILE* trace = fopen(argv[2], "wb");
    if (!trace) return 6;
    codtendo_dump_trace(trace);
    fclose(trace);
    printf("{\"dispatches\":%llu,\"pc\":\"0x%08X\",\"missing\":\"0x%08X\",\"exception\":%u,"
           "\"srr0\":\"0x%08X\",\"srr1\":\"0x%08X\",\"dar\":\"0x%08X\","
           "\"dsisr\":\"0x%08X\",\"r1\":\"0x%08X\",\"lr\":\"0x%08X\"}\n",
           dispatches, cpu.pc, missing, cpu.exception, cpu.srr0, cpu.srr1,
           cpu.dar, cpu.dsisr, cpu.gpr[1], cpu.lr);
    cpu_free(&cpu);
    return 0;
}
