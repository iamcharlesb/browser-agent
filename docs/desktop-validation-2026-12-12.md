# Desktop validation — December 12, 2026

Pilo now recognizes embedded-browser shorthand, reports native tabs before the agent attaches, and keeps its workspace alive when the window is closed. The native app was launched and its installed UI refreshed when idle. Native tabs, embedded mode, background controls, and the Dock target were verified; current user work was preserved.

## Findings and fixes

| Observed behavior | Implementation cause | Change and verification |
|---|---|---|
| “use the in browser” did not enable page tools | Browser intent recognized “use the browser” but skipped embedded-browser variants | Shared explicit-browser wording recognizes in browser, inbrowser, in-app, embedded, internal, and built-in variants. Opt-outs and chat-only scope remain enforced. |
| Desktop could have a tab while status showed no agent session | Status only queried the lazily created controller | Status queries the private desktop broker and reports availability separately from attachment. Electron integration checks availability and one native tab before attaching. |
| Full-window browser failed its width assertion | Later three-column rail CSS overrode focus layout | Focus layout explicitly hides both rail and sidebar. Full width, Escape restoration, and expansion accessibility state pass. |
| Send overflowed a narrow chat pane | Composer controls could not wrap | Toolbar wraps and the engine picker shrinks. Three split widths verify input, Send, scrolling, and a stable composer. |
| Closing the window destroyed browser tabs | Close handler disposed the workspace | Close now hides the existing window and popout. Explicit Quit disposes tabs and stops the server. Background throttling is disabled for the UI and native pages. |
| Utility tab labels clipped without a clear scroll affordance | Scrollbar was hidden in a narrow pane | Compact container styling and a visible thin scrollbar keep utility navigation reachable. |

The rendered interface was inspected and compared with the CSS, event handlers, preload bridge, and server behavior. This was a functional UX review of Pilo; it was not a measured comparison with another product or a full redesign.

## Results

- Full runtime suite: **581 passed, 0 failed, 0 skipped**, including the required secret scan and isolated `.test-dist` compilation.
- Dedicated new regression suite: **25 passed, 0 failed**.
- Real Electron integration: passed with hidden initial startup; validates real native tabs and Playwright attachment, screenshot capture, rich editor title/body entry, viewport resizing, tab switching, popup opener, UI reload, backend restart, chat ownership, hidden-window completion, window close, and reopening. Server and desktop data use isolated temporary directories. Chat completion is a deterministic fixture.
- Production TypeScript build and JavaScript syntax checks pass. Git whitespace check passes.

Reproduce from `node/browser_agent`:

```sh
npm test
npm run test:desktop:regression
npm run test:desktop -- --background-start
npm run build:production
```

## The 25 new regression cases

| # | Case | Result |
|---|---|---|
| 1 | Recognize “use the in browser” | Pass |
| 2 | Recognize “Use the in-app browser” | Pass |
| 3 | Recognize “check your inbrowser” | Pass |
| 4 | Recognize “inspect the embedded browser” | Pass |
| 5 | Recognize “open the built-in browser” | Pass |
| 6 | Recognize “use Pilo’s internal browser” | Pass |
| 7 | Observe the current tab when requested | Pass |
| 8 | Browser information questions do not grant browsing | Pass |
| 9 | Writing requests do not grant browsing | Pass |
| 10 | An explicit in-app-browser opt-out blocks browsing | Pass |
| 11 | Chat-only mode blocks browser access and initial observation | Pass |
| 12 | An offered-browser confirmation grants only the relevant continuation | Pass |
| 13 | Window close hides and prevents destruction | Pass |
| 14 | Explicit Quit permits shutdown | Pass |
| 15 | Background mode hides chat and browser popout | Pass |
| 16 | Reopening restores a minimized window before focusing | Pass |
| 17 | Reopening restores an existing browser popout | Pass |
| 18 | A destroyed main window can be recreated | Pass |
| 19 | Background requests tolerate missing/destroyed windows | Pass |
| 20 | Private broker reports native tabs before agent attachment | Pass |
| 21 | Missing broker credentials are rejected | Pass |
| 22 | Requests originating from websites are rejected | Pass |
| 23 | Authorized tab commands execute once | Pass |
| 24 | Malformed JSON executes no command | Pass |
| 25 | Oversized input executes no command | Pass |

The wider suite also exercises model request/response handling, tool failures, Stop, outward-action approval, payments, scheduling grants, saved state, CLI behavior, multi-bot ownership, and local sign-in. Many of those checks use mocked model responses. Passing them is evidence for application behavior, not a score for open-ended reasoning or every external website. A separate real-model capability evaluation completed 100 cases; 97 met the reviewed output requirements (the remaining three missed SEO article length requirements). No real posting or purchase campaign was run.

## Background behavior

Use **Settings → Run in background**, **File → Run in Background**, or **Cmd+Shift+B**. Closing the window has the same effect. Open Pilo again from the Dock or its menu-bar icon. **Quit Pilo** stops the runtime.

`npm run desktop -- --background` starts hidden. Background mode preserves already authorized work; it does not create tasks, paid schedules, or model calls by itself. Approvals and human verification still wait for the operator. The Mac must remain awake. This is local background operation, not a login service, crash-proof daemon, or resumable execution after quitting/rebooting.


## Installed workflows and final navigation verification

Six real-model, tool-driven workflows passed against the installed runtime. Evidence is in the repository root `output/pilo-installed-workflows/report.md` (local ignored artifacts):

- Browser form entry, select/quantity changes, quote calculation, shipping tab, tab return, arithmetic and saved report; actual page subtotal and artifact verified.
- Coding: write an accent-normalizing CommonJS function and four tests, run them through the terminal, read back files; independently rerun saved tests successfully.
- Research: retrieve SEO playbook, search, fetch Google primary guidance and save a sourced brief.
- Marketing: retrieve Instagram and Reddit playbooks, inspect a local brand brief and save grounded caption/Reel/Reddit drafts.
- Memory: save and read a reference note, then independently verify persisted state. Step-event messages are truncated, so the initial phrase-only grader was corrected to check the stored note and explicit reference-only status.
- Memory across runs: retrieve the exact verification marker from a separate invocation.

The installed UI passed click-based checks for the Workspace accordion (Tasks, Workflows, Review, New Huddle), table/New Task modal, visible saved/catalog bot remove buttons, search results and Escape dismissal, unified Choose model panel, and moving utility tabs into the top header while expanded. Catalog removal hides a sidebar entry; Discover bots retains its profile. Tests remove only isolated fixtures. Native popup, hidden-start/background completion and close/reopen checks pass separately.

Reproduce installed checks while Pilo is idle:

```sh
node scripts/verifyInstalledUi.cjs
PILO_VERIFY_MAX_STEPS=20 PILO_VERIFY_MAX_SECONDS=180 node scripts/testInstalledWorkflows.cjs
```

The workflow script makes real configured-model calls, creates local verification artifacts/files and stores a test-bot memory note. It grants only the named verification file writes and test command; it does not post, send, buy, or create a schedule.


## Marketing consolidation and reference-based website design

The sidebar now has one More accordion containing Tasks, Workflows, Review, New Huddle, Tools and Discover bots. Marketing replaces the default channel/SEO/content/advertising/funnel/positioning catalog entries. Named persona bots and non-marketing specialists remain separate. Existing channel records retain their IDs, messages, custom fields and huddle membership; they are linked as previous Marketing chats. The last selected channel restores to Marketing, and inherited active work contributes to its activity indicator.

Marketing can read inherited job/schedule/workflow assignments and request a specific channel history through knowledge_base. Existing assignments retain their original identifiers and permission grants; old assignments execute with the combined role while preserving conversation ownership. The update notice is generated by application code once, with no model/browser/job wakeup.

A website/interface design request based on a linked social post now counts as page work. It supplies visual observations to the configured model and instructs it to choose an accessible post, inspect its actual visual/caption, retain source attribution, create original HTML, and check the rendered result. Text-only mode and explicit browser opt-outs remain enforced. Real Instagram inspection reached the post permalink and carousel and created a local website artifact.

The live loop exposed two additional problems and fixed them:

- A run receipt can arrive before discussion metadata. Stopping that run now resolves its discussion and cancels related peer work rather than orphaning it; unrelated agents continue running.
- Mutable HTML artifacts were served with a one-hour cache. Artifacts now use private/no-store responses, and create_document returns an absolute, content-versioned rendered preview URL. A real browser overwrite/reopen regression verifies the latest revision appears. JSON preview metadata is explicitly distinguished from the rendered page.

The full required npm test suite passes 581 cases, including secret scanning, role budgets, migration/idempotency, stored assignment/history reads, one-time announcement behavior, visual screenshot delivery, Stop isolation, and artifact cache freshness. Live-model test traces and generated website/layout screenshots remain in the ignored root output/pilo-installed-workflows directory.


The Marketing merge update now includes a deterministic context inventory and a table of carried-forward schedules, workflows, jobs, saved assignments and identifiable requests from previous chats. Chat-only requests remain explicitly status-unverified; no job is created from them. The sidebar has a persistent unread badge, cleared by reviewing the update. Refresh only rereads local records. The previous-chat selector is a compact toolbar dropdown, and the Marketing header uses a short channel subtitle.

Final live reference workflow: PASS in 27 steps. The agent inspected an actual Instagram post/carousel, saved original HTML, opened the content-versioned rendered preview, checked navigation and attribution, and finished with the artifact and exact source. Independent Playwright checks rendered the latest page at 1440×1000 and 390×844, confirming one main heading, source attribution and no horizontal overflow. Evidence: root output/pilo-installed-workflows/instagram-design.json and design-layout-check.json.

## Follow-up: conversation ownership and visual execution

The initial 581-test result did not prove reference-clone fidelity or independent Pilo routing. Follow-up changes remove automatic specialist matching from Pilo's composer, register its own operating profile, prevent unknown queued work from attaching to the open conversation, and make sidebar Close preserve saved bot records and huddle references. Fresh tool screenshots and generated-image bytes now reach the next Responses/Chat model turn. Reference image generation uses the Images edit endpoint with the actual source pixels, rejects missing references for clone mode, and derives source-sized output using local provider constraints. Reasoning levels and model versions are environment metadata; selected effort is forwarded to both provider API formats and schedules.

A real installed Pilo run inspected workspace files, retrieved an SEO playbook, calculated 391, and saved the report while the UI switched between Pilo and Marketing. Installed model groups and the nonwrapping footer passed UI checks. A real private reference-image edit restored the intended centered sky/meadow hero, pill navigation, lime controls, trust strip, and pale About section. Pixel identity is not asserted. Later live reruns were blocked by provider credit exhaustion (HTTP 429), so the final source-size correction and profile-to-post rerun remain unverified against a paid provider. Credit exhaustion now has an explicit operational failure and is not treated as a transient retry.

The proposed one-agent/skills architecture and preservation requirements are in `pilo-agent-workspace.md`. The complete skills migration is not part of these repair changes.

Final local regression run: **592 passed, 0 failed, 0 skipped**, including the secret scan. Production build and Git whitespace checks passed. The installed runtime was reloaded while idle with its native browser tab preserved; final UI checks passed for Tasks/New Task, More navigation, expanded utility tabs, command search, sorted model versions, single-line footer and the concise Pilo header without the duplicate hero. Live paid workflows remain subject to the credit blocker described above.
