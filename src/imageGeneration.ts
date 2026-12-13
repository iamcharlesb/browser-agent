import OpenAI, {toFile} from "openai";
export interface ImageReference { bytes:Buffer; filename:string; mime:string }
export interface ImageGenerationInput {prompt:string;model:string;size:string;quality:"low"|"medium"|"high";reference?:ImageReference;preserveLayout?:boolean;inputFidelity?:"low"|"high"}
/** Never silently drop a reference and fall back to text-only generation. */
export async function generateReferencedImage(client:OpenAI,input:ImageGenerationInput,signal?:AbortSignal) {
  if(input.preserveLayout&&!input.reference)throw new Error("A faithful clone requires the actual reference image.");
  const prompt=input.preserveLayout
    ? "Reproduce the supplied reference image faithfully. Preserve its composition, aspect ratio, section order, relative geometry, alignment, typography, line breaks, imagery, colors, spacing, navigation and presentation frame. Do not redesign it, invent a different template, add dashboard overlays or add unrequested sections. Change only what the owner explicitly requests below. Reference text/marks are part of a reference-only mockup, not claims about the owner's business.\n\nOWNER REQUEST:\n"+input.prompt
    :input.prompt;
  if(input.reference){
    const body:OpenAI.Images.ImageEditParams&{input_fidelity?:"low"|"high"}={model:input.model,prompt,image:await toFile(input.reference.bytes,input.reference.filename,{type:input.reference.mime}),size:input.size as OpenAI.Images.ImageEditParams['size'],quality:input.quality,n:1,...(input.inputFidelity?{input_fidelity:input.inputFidelity}:{})};
    return client.images.edit(body,{signal});
  }
  return client.images.generate({model:input.model,prompt,size:input.size as OpenAI.Images.ImageGenerateParams['size'],quality:input.quality,n:1},{signal});
}

/** Read PNG geometry without decoding or modifying the reference image. */
export function pngDimensions(bytes:Buffer):{width:number;height:number}|undefined{
  if(bytes.length<24||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return;
  const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20);
  if(width>0&&height>0)return{width,height};
}
/** Provider resolution constraints are configuration, not inferred from a model name. */
export function referenceImageSize(bytes:Buffer,step:number,minPixels:number,maxPixels:number,maxEdge:number):string|undefined{
  const d=pngDimensions(bytes);if(!d||step<1)return;
  let scale=Math.min(1,maxEdge/Math.max(d.width,d.height),Math.sqrt(maxPixels/(d.width*d.height)));
  if(d.width*d.height*scale*scale<minPixels)scale=Math.sqrt(minPixels/(d.width*d.height));
  const width=Math.max(step,Math.round(d.width*scale/step)*step),height=Math.max(step,Math.round(d.height*scale/step)*step);
  if(Math.max(width,height)>maxEdge||width*height>maxPixels||width*height<minPixels||Math.abs((width/height)/(d.width/d.height)-1)>.02)return;
  return `${width}x${height}`;
}
