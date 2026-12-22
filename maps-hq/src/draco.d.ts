// The vendored Draco wrapper (vendor/draco) exports the decoder factory as its default.
declare module '*/draco_wasm_wrapper.mjs' {
  const DracoDecoderModule: (opts: object) => Promise<unknown>;
  export default DracoDecoderModule;
}
