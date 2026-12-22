/**
 * The crate page's heavy parts, each behind its own import(), so none of them is
 * in its First Load JS:
 *
 *   Crate3D  three, @react-three/fiber and the scene (lib/shop)
 *   Finish   @react-three/postprocessing: bloom, vignette, grain
 *   Knocks   @react-three/rapier, which brings about 2 MB of wasm with it
 */
export const loadCrate3D = () => import("./Crate3D");
export const loadFinish = () => import("./Finish");
export const loadKnocks = () => import("./Knocks");
