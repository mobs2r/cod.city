#ifndef CODTENDO_WII_PLATFORM_CPU_H
#define CODTENDO_WII_PLATFORM_CPU_H

#include <stdbool.h>
#include <stdint.h>
#include <string.h>
#include "cpu/cpu.h"

typedef struct {
    uint32_t spr[1024];
    uint32_t performance_register_writes;
} CodtendoWiiCpu;

static inline void codtendo_wii_cpu_reset(CodtendoWiiCpu* platform) {
    memset(platform, 0, sizeof(*platform));
    platform->spr[1008] = 0x0011C664u; /* Broadway HID0 */
    platform->spr[1011] = 0x83900000u; /* Broadway HID4 */
}

static inline bool codtendo_wii_cpu_instruction(CodtendoWiiCpu* platform, CPUState* cpu, uint32_t raw, uint32_t cia) {
    uint32_t xo;
    uint32_t reg;
    uint32_t spr;
    if ((raw >> 26) != 31u) return false;
    xo = (raw >> 1) & 0x3FFu;
    /* Browser RAM has no separate CPU I/D cache. These cache-control forms
       preserve memory, unlike dcbz, DMA or locked-cache operations. */
    if ((xo == 54u || xo == 86u || xo == 470u || xo == 982u) &&
        (raw & 0x03E00001u) == 0) {
        cpu->pc = cia + 4u;
        return true;
    }
    if (xo != 339u && xo != 467u) return false; /* mfspr / mtspr */
    reg = (raw >> 21) & 31u;
    spr = ((raw >> 16) & 31u) | ((raw >> 6) & 0x3E0u);
    if (spr >= 1024u) return false;
    if (xo == 339u) {
        cpu->gpr[reg] = platform->spr[spr];
    } else {
        platform->spr[spr] = cpu->gpr[reg];
        if (spr == 952u || spr == 953u || spr == 954u || spr == 956u || spr == 957u || spr == 958u)
            platform->performance_register_writes++;
    }
    cpu->pc = cia + 4u;
    return true;
}

#endif
