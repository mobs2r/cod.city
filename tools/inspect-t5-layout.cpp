#include <cstddef>
#include <cstdint>
#include <cstdio>

#include "../.research/OpenAssetTools/src/Common/Game/T5/T5_Assets.h"

#define FIELD(type, name) std::printf(#type "." #name "=%zu\n", offsetof(T5::type, name))

int main()
{
    std::printf("GfxWorld=%zu\n", sizeof(T5::GfxWorld));
    std::printf("GfxWorldDraw=%zu\n", sizeof(T5::GfxWorldDraw));
    std::printf("GfxWorldVertex=%zu\n", sizeof(T5::GfxWorldVertex));
    std::printf("GfxSurface=%zu\n", sizeof(T5::GfxSurface));
    std::printf("GfxStaticModelDrawInst=%zu\n", sizeof(T5::GfxStaticModelDrawInst));
    FIELD(GfxWorld, name);
    FIELD(GfxWorld, baseName);
    FIELD(GfxWorld, surfaceCount);
    FIELD(GfxWorld, draw);
    FIELD(GfxWorld, dpvs);
    FIELD(GfxWorldDraw, vertexCount);
    FIELD(GfxWorldDraw, vd);
    FIELD(GfxWorldDraw, indexCount);
    FIELD(GfxWorldDraw, indices);
    FIELD(GfxWorldDpvsStatic, smodelCount);
    FIELD(GfxWorldDpvsStatic, staticSurfaceCount);
    FIELD(GfxWorldDpvsStatic, smodelInsts);
    FIELD(GfxWorldDpvsStatic, surfaces);
    FIELD(GfxWorldDpvsStatic, smodelDrawInsts);
    FIELD(GfxSurface, tris);
    FIELD(GfxSurface, material);
    FIELD(srfTriangles_t, firstVertex);
    FIELD(srfTriangles_t, vertexCount);
    FIELD(srfTriangles_t, triCount);
    FIELD(srfTriangles_t, baseIndex);
    return 0;
}
