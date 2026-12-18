// renderVals(): the flat object the template binds against. Names, shapes and
// styles follow the Claude Design prototype; values come from the snapshot at
// the time-machine offset (state.snapOffset) and the live store.
//
// makeCtx() (ctx.js) computes what several surfaces share; then one function per
// surface (src/vals/<surface>.js, same `this`) returns that surface’s keys. The
// surfaces’ keys are disjoint, so the merge order below only sets key order.
import { makeCtx } from './ctx.js';
import { shellVals } from './shell.js';
import { homeVals } from './home.js';
import { projectsVals } from './projects.js';
import { projectPageVals } from './project-page.js';
import { tasksVals } from './tasks.js';
import { scrubVals } from './scrub.js';
import { runsVals } from './runs.js';
import { askVals } from './ask.js';
import { paletteVals } from './palette.js';
import { focusVals } from './focus.js';
import { commitVals } from './commit.js';
import { overlaysVals } from './overlays.js';
import { automationsVals } from './automations.js';
import { claudeVals } from './claude.js';
import { claudeLibVals } from './claude-lib.js';
import { claudeChatVals } from './claude-chat.js';
import { historyVals } from './history.js';
import { systemVals } from './system.js';
import { lifeVals } from './life.js';
import { extrasVals } from './extras.js';
import { claudeVaultVals } from './claude-vault.js';
import { githubVals } from './github.js';
import { accountsVals } from './accounts.js';
import { moneyVals } from './money.js';
import { briefVals } from './brief.js';
import { reachVals } from './reach.js';
import { moneyAccessVals } from './money-access.js';
import { driftVals } from './drift.js';   // System › Machine › How the PC changed: ONE top-level key, dftv
import { sessionsBoardVals } from './sessions-board.js';
import { deliveryCheckVals } from './delivery-check.js';   // batch 2: the phone-and-language check under the delivery card (dck*)
import { clientsVals } from './clients-list.js';   // batch 2: Projects › Clients (cls*)
import { deliveryVals } from './delivery.js';   // Client delivery card on the project page (dlv*)
import { cheatsVals } from './cheats.js';   // batch 7: cheat codes (timing overlay, accent palette, found list): ONE top-level key chtv
import { versionCardVals } from './version-card.js';   // batch 7: the 1.2 s New-version card (Console layer only): ONE top-level key vcdv
import { memoryCardVals } from './memory-card.js';   // batch 7: Settings > Memory card (Console layer only): ONE top-level key mcdv
import { delightsVals } from './delights.js';   // batch 7: small delights (ornament, attract scene, back room; Console layer only): ONE top-level key dlxv
import { shelfVals } from './shelf.js';   // batch 7: the cartridge shelf in Projects: ONE top-level key shfv
import { consoleSkinVals } from './console-skin.js';   // batch 7: Console layer: ONE top-level key cslv
import { securityVals } from './security.js';   // Security space (batch 4): ONE top-level key secv (the 1015 ceiling)
import { cosmosVals } from './cosmos.js';   // Cosmos space (key 0): the Feed, lightbox, index overlay and import report (cos*)
import { briefHistoryVals } from './brief-history.js';   // what the Brief noticed and how it ended: Operator rows, footer, all-clear card (bhs*)
import { todayVals } from './today.js';   // Home › Where today went: the ribbon (tdy*)
import { collectVals } from './collect.js';   // Cosmos › Collect: one pasted link, Look, Save one file; also the Feed's own condition (clcv.feedOn): ONE top-level key clcv
import { vaultDeskVals } from './vault-desk.js';   // Life › Notes › Vault desk: today's daily note and one capture line: ONE top-level key vdkv
import { crewVals } from './crew.js';   // Claude › Crew: the installed skills by role and Start: ONE top-level key crwv
import { moneyStartVals } from './money-start.js';   // Money in one minute: the start card + the quick line (mst*)
import { launcherVals } from './launcher.js';   // batch 9: Settings > Launcher: ONE top-level key lnchv (the Open workspace button nests as pg.workspace)
import { lanternVals } from './lantern.js';   // batch 11: the Lantern look (a tarot card per project, five readout cards, face-down cards for numbers not read yet): ONE top-level key lntv
import { workbenchVals } from './workbench.js';   // batch 8: the Workbench look (look attribute + five small illustrations): ONE top-level key wbnv

const SURFACES = [
  shellVals, homeVals, projectsVals, projectPageVals, tasksVals, scrubVals, runsVals, askVals, paletteVals,
  focusVals, commitVals, overlaysVals, automationsVals, claudeVals, claudeLibVals, claudeChatVals, historyVals, systemVals, lifeVals, extrasVals, claudeVaultVals, githubVals, accountsVals, moneyVals, briefVals, briefHistoryVals, reachVals, moneyAccessVals, todayVals, sessionsBoardVals, moneyStartVals, deliveryVals, shelfVals, memoryCardVals, cheatsVals, versionCardVals, delightsVals, deliveryCheckVals, clientsVals, cosmosVals, driftVals, securityVals, crewVals, vaultDeskVals, collectVals, workbenchVals, lanternVals, launcherVals, consoleSkinVals,
];

export function renderVals() {
  const ctx = makeCtx.call(this);
  const out = {};
  for (const surface of SURFACES) Object.assign(out, surface.call(this, ctx));
  return out;
}
