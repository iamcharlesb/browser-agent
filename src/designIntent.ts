/** Observable design contract; a faithful clone is different from a new interpretation. */
export type DesignMode = "clone" | "inspiration";
export function designMode(task: string): DesignMode | undefined {
  const marker=task.lastIndexOf("User request:");
  const text=(marker<0?task:task.slice(marker+13)).trim();
  if (/\bgit\s+clone\b|\bclone\b[^\n]{0,40}\b(?:repository|repo|database|disk|branch)\b/i.test(text)) return;
  if (!/https?:\/\/(?:www\.)?instagram\.com\/(?:p|reel)\//i.test(text) && !/\b(?:design|website|web\s*page|landing|ui|screenshot|image|post|visual|template|templ[a-z]*|layout|composition)\b/i.test(text)) return;
  if (/\b(?:clone|replicate|reproduce)\b|\b(?:same|exact|identical)\s+(?:format|layout|design|composition|template)\b|\b(?:don['’]?t|do not)\s+(?:need|want)\s+(?:a\s+)?different\s+templ[a-z]*\b/i.test(text)) return "clone";
  if (/\b(?:inspired by|inspiration|reinterpret|redesign|based on)\b/i.test(text)) return "inspiration";
}
export function designContract(mode: DesignMode): string {
  return mode === "clone"
    ? "FAITHFUL CLONE CONTRACT: The owner wants the same design/format, not a different template. First inspect the actual reference pixels. Lock the canvas/aspect ratio, section order, alignment, relative sizes, navigation shape, headline line breaks, typography, colors, spacing, background imagery, overlays and surrounding presentation frame. State a compact observable layout checklist; do not expose private internal reasoning. Change only what was requested. Do not replace a centered photographic hero with a split dashboard, add unrequested sections or invent a different brand. Preserve visible reference text/marks for this reference clone; never claim reference customer logos/metrics as verified facts about the owner's business. Respect the requested output: PNG stays an image; a working website stays HTML/code. When cloning a website shown in a reference post, default to responsive HTML/CSS with real text, layout and functional controls. Generate a standalone image only when the user explicitly requests image output. Inspect the reference once, create the working artifact, open its versioned preview and verify it. Avoid repeated source extraction after the visible structure is understood. For image output call generate_image with the actual reference_image filename or an exact reference_selector and preserve_layout=true; text-only generation is insufficient. If the reference cannot be captured, report the blocker rather than substituting an imagined layout. Compare the final rendered output against this same reference section by section and repair material differences before claiming a faithful clone. Keep the exact source attribution available."
    : "INSPIRATION CONTRACT: A new interpretation is allowed. Inspect the actual reference, identify the visual cues retained and explicitly distinguish intentional changes from reproduced elements. Preserve the requested output format.";
}
