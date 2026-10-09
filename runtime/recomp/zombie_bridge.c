#include "../../.runtime/dolrecomp-slice/zombie/generated/generated.h"

int codtendo_zombie_run(CPUState* state, u32 blocks) {
    return dolrecomp_run_blocks(state, blocks);
}
