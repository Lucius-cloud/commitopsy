/** Whether 3D is drawn without a graphics card, which takes far longer. */
export function drawsSlowly(
  context: WebGLRenderingContext | WebGL2RenderingContext
) {
  const details = context.getExtension("WEBGL_debug_renderer_info");
  const name = String(
    context.getParameter(details?.UNMASKED_RENDERER_WEBGL ?? context.RENDERER)
  );
  return /swiftshader|llvmpipe|softpipe|basic render/i.test(name);
}
