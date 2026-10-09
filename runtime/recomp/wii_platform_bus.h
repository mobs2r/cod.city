#ifndef CODTENDO_WII_PLATFORM_BUS_H
#define CODTENDO_WII_PLATFORM_BUS_H

#include <stdint.h>
#include <string.h>

typedef struct {
    uint32_t address;
    uint64_t value;
    uint8_t size;
} CodtendoWiiRegister;

typedef struct {
    CodtendoWiiRegister registers[256];
    uint32_t register_count;
    uint32_t reads;
    uint32_t writes;
    uint32_t last_read_address;
    uint32_t last_write_address;
} CodtendoWiiBus;

static inline void codtendo_wii_bus_reset(CodtendoWiiBus* bus) {
    memset(bus, 0, sizeof(*bus));
}

static inline uint64_t codtendo_wii_bus_read(CodtendoWiiBus* bus, uint32_t address, uint8_t size) {
    (void)size;
    bus->reads++;
    bus->last_read_address = address;
    /* Until individual devices are HLE'd, expose them as idle. Mirroring writes
       back here makes PPC code wait forever for Starlet/IOS side effects. */
    return 0;
}

static inline void codtendo_wii_bus_write(CodtendoWiiBus* bus, uint32_t address, uint64_t value, uint8_t size) {
    uint32_t index;
    bus->writes++;
    bus->last_write_address = address;
    for (index = 0; index < bus->register_count; index++) {
        if (bus->registers[index].address == address && bus->registers[index].size == size) {
            bus->registers[index].value = value;
            return;
        }
    }
    if (bus->register_count < sizeof(bus->registers) / sizeof(bus->registers[0])) {
        CodtendoWiiRegister* reg = &bus->registers[bus->register_count++];
        reg->address = address;
        reg->value = value;
        reg->size = size;
    }
}

#endif
