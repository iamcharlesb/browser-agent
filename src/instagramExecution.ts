import type { Locator, Page } from "playwright";
import { instagramTarget, type InstagramOutcome, type InstagramProposal } from "./instagramQueue";

async function singleVisible(locator: Locator, timeout: number): Promise<Locator> {
  await locator.first().waitFor({ state: "visible", timeout });
  if (await locator.count() !== 1) throw new Error("Instagram showed more than one matching control.");
  return locator;
}

export async function executeInstagramProposal(
  page: Page, item: InstagramProposal, origin: string, navigationTimeout: number, timeout: number
): Promise<InstagramOutcome> {
  const target = instagramTarget(item.target, item.kind, origin);
  const onTarget = () => {
    if (instagramTarget(page.url(), item.kind, origin) !== target) throw new Error("Instagram redirected away from the reviewed target.");
  };
  await page.goto(target, { waitUntil: "domcontentloaded", timeout: navigationTimeout });
  onTarget();

  const main = page.getByRole("main");
  const header = main.locator("header");
  const article = main.getByRole("article");
  const profile = page.locator("nav a, [role=navigation] a").filter({
    has: page.locator('[alt$="profile picture" i], [aria-label="Profile" i]')
  }).or(page.locator('nav a[aria-label="Profile" i], [role=navigation] a[aria-label="Profile" i]')).filter({ visible: true });
  async function account(): Promise<string> {
    const link = await singleVisible(profile, timeout);
    return instagramTarget(new URL((await link.getAttribute("href")) || "", origin).href, "follow", origin);
  }
  const actor = await account();
  const actorPath = new URL(actor).pathname;
  const actorLink = page.locator(`a[href="${actorPath}"], a[href="${actorPath.slice(0, -1)}"], a[href="${actor}"]`);
  // Comment reactions can also have Like/Unlike buttons. Use the post action bar.
  const postActions = article.locator('section[aria-label="Post actions"]').or(
    article.locator("section").filter({ has: page.locator('svg[aria-label="Comment"]') })
  ).filter({ visible: true });
  const reaction = (name: "Like" | "Unlike") => postActions.getByRole("button", { name, exact: true }).or(
    postActions.locator(`button:has(svg[aria-label="${name}"]), [role=button]:has(svg[aria-label="${name}"])`)
  ).filter({ visible: true });
  const relationship = header.getByRole("button", { name: /^(Following|Requested)(?:\s+Down chevron icon)?$/i }).filter({ visible: true });
  const ownComment = article.locator('li, [role="listitem"]').filter({ has: actorLink })
    .getByText(item.comment || "", { exact: true }).filter({ visible: true });

  if (item.kind !== "follow") await singleVisible(article, timeout);
  if (item.kind === "like") await singleVisible(postActions, timeout);
  const confirmation = item.kind === "follow" ? relationship : item.kind === "like" ? reaction("Unlike") : ownComment;
  if (await confirmation.count() > 0) {
    onTarget();
    return { status: "already_present", detail: "Instagram already showed the reviewed outcome before execution." };
  }

  if (item.kind === "comment") {
    const commentLabel = /^(add a comment|write a comment)/i;
    const editor = await singleVisible(article.getByRole("textbox", { name: commentLabel })
      .or(article.getByPlaceholder(commentLabel)).filter({ visible: true }), timeout);
    const publish = article.getByRole("button", { name: "Post", exact: true }).filter({ visible: true });
    onTarget();
    await editor.fill(item.comment!, { timeout });
    const entered = await editor.evaluate(element =>
      element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element.value : element.textContent
    );
    if (entered !== item.comment) throw new Error("Instagram changed the reviewed comment text.");
    const button = await singleVisible(publish, timeout);
    onTarget();
    await button.click({ timeout });
  } else {
    const button = item.kind === "follow"
      ? header.getByRole("button", { name: "Follow", exact: true }).filter({ visible: true })
      : reaction("Like");
    const control = await singleVisible(button, timeout);
    onTarget();
    await control.click({ timeout });
  }

  await singleVisible(confirmation, timeout);
  await page.reload({ waitUntil: "domcontentloaded", timeout: navigationTimeout });
  onTarget();
  const verified = await singleVisible(confirmation, timeout);
  if (await account() !== actor) throw new Error("The signed-in Instagram account changed.");
  onTarget();
  if (item.kind === "comment" && await verified.textContent() !== item.comment) {
    throw new Error("Instagram did not display the exact reviewed comment after reload.");
  }
  const detail = item.kind === "follow" ? "Verified profile status after reload: " + (await verified.innerText()) + "."
    : item.kind === "like" ? "Verified the post was liked after reload." : "Verified the reviewed comment under the signed-in account after reload.";
  return { status: "verified", detail };
}
