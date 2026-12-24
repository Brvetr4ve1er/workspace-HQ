// Cosmos › Collect: paste one link, Look, see what the page or file really holds, Save ONE file per click into the Bridge's grab folder.
// <!-- v5: Collect --> new fragment, joined in tpl/cosmos.tpl.js after the Feed. It wraps itself in clcv.on (true only on Cosmos › Collect),
// so the integrator places it without a condition of its own. dc-lite dialect only: dotted paths, !, ===; EVERY value is one key under
// clcv, finished by vals/collect.js (answer from main: dashboard/collect.js). A preview is a data: URL main built from verified picture
// bytes (page CSP img-src 'self' data: file:); the renderer never loads a remote address. Text is bound as TEXT only.
const BTN = 'display:inline-flex;align-items:center;justify-content:center;gap:8px;height:28px;padding:0 10px;font-size:12px;background:var(--card);color:var(--text);border:1px solid var(--frame);border-radius:8px;font-family:var(--term);line-height:1;white-space:nowrap;cursor:pointer;transition:transform .12s, background .15s, border-color .15s, filter .15s';
const BTN_HOVER = 'style-hover="border-color:var(--frame-hi);transform:translateY(-1px)" style-active="transform:translateY(1px) scale(.98)"';
const GOLD = 'display:inline-flex;align-items:center;justify-content:center;gap:8px;height:28px;padding:0 10px;font-size:12px;background:var(--gold);color:#1a0f0a;border:1px solid var(--gold);font-weight:600;border-radius:8px;font-family:var(--term);line-height:1;white-space:nowrap;cursor:pointer;transition:transform .12s, background .15s, border-color .15s, filter .15s';
const GOLD_HOVER = 'style-hover="filter:brightness(1.1);transform:translateY(-1px)" style-active="transform:translateY(1px) scale(.98)"';
const LABEL = 'font-family:var(--term);font-size:11px;letter-spacing:.02em;text-transform:lowercase;font-weight:500;color:var(--muted)';
const INPUT = 'flex:1 1 280px;min-width:0;height:32px;padding:0 10px;background:var(--ink);color:var(--text);border:1px solid var(--frame);border-radius:8px;font-family:var(--term);font-size:13px';
const CARD = 'padding:14px 16px;background:var(--card);border:1px solid var(--frame);border-radius:12px';
const ROW = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap';
const THUMB = 'flex:0 0 72px;width:72px;height:72px;border-radius:8px;border:1px solid var(--frame);background:var(--ink);display:flex;align-items:center;justify-content:center;overflow:hidden';

export default String.raw`        <!-- v5: Cosmos › Collect — one pasted link, one bounded Look, one file per Save into Downloads/WorkspaceHQ/grabs/<site>/ -->
        <sc-if value="{{ clcv.on }}" hint-placeholder-val="{{ false }}">
          <section data-clc="view" aria-label="Collect: save a picture or video from a link" style="display:flex;flex-direction:column;gap:12px">
            <div style="${CARD};display:flex;flex-direction:column;gap:10px">
              <div style="${ROW}"><input data-clc="url" type="url" value="{{ clcv.url }}" onChange="{{ clcv.onUrl }}" onKeyDown="{{ clcv.onKey }}" disabled="{{ !clcv.canType }}" aria-label="Link to a page or a media file" placeholder="https://… a page or a picture/video file" autocomplete="off" spellcheck="false" style="${INPUT}"><button type="button" data-clc="look" onClick="{{ clcv.look }}" disabled="{{ !clcv.canLook }}" style="${GOLD}" ${GOLD_HOVER}>{{ clcv.lookLabel }}</button></div>
              <div data-clc="note" style="font-size:12px;color:var(--faint)">{{ clcv.note }}</div>
            </div>
            <sc-if value="{{ clcv.offline }}" hint-placeholder-val="{{ false }}"><div data-clc="offline" style="font-size:13px;color:var(--muted)">{{ clcv.offlineText }}</div></sc-if>
            <sc-if value="{{ clcv.idle }}" hint-placeholder-val="{{ false }}"><div data-clc="idle" style="font-size:13px;color:var(--muted)">{{ clcv.idleText }}</div></sc-if>
            <sc-if value="{{ clcv.busy }}" hint-placeholder-val="{{ false }}"><div role="status" data-clc="busy" style="font-size:13px;color:var(--muted)">Looking… one page, robots.txt first, at most 12 seconds of checking files.</div></sc-if>
            <sc-if value="{{ clcv.hasResult }}" hint-placeholder-val="{{ false }}">
              <div style="display:flex;flex-direction:column;gap:10px">
                <div style="${ROW}"><span data-clc="cap" data-state="{{ clcv.capState }}" style="${LABEL};color:var(--text)">{{ clcv.capLabel }}</span><span style="font-size:12px;color:var(--muted)">{{ clcv.capWords }}</span><span style="flex:1"></span><span data-clc="count" style="font-size:12px;color:var(--faint)">{{ clcv.countText }}</span></div>
                <sc-if value="{{ clcv.hasTitle }}" hint-placeholder-val="{{ false }}"><div data-clc="title" style="font-size:15px;word-break:break-word">{{ clcv.title }}</div></sc-if>
                <div data-clc="page" style="font-size:12px;color:var(--faint);word-break:break-all">{{ clcv.page }}</div>
                <sc-if value="{{ clcv.hasError }}" hint-placeholder-val="{{ false }}"><div role="status" data-clc="error" style="${CARD};border-color:var(--orange);font-size:13px">{{ clcv.errorText }}</div></sc-if>
                <sc-if value="{{ clcv.hasNext }}" hint-placeholder-val="{{ false }}"><div data-clc="next" style="font-size:12px;color:var(--muted)">{{ clcv.next }}</div></sc-if>
                <sc-if value="{{ clcv.hasWarnings }}" hint-placeholder-val="{{ false }}"><div data-clc="warnings" style="display:flex;flex-direction:column;gap:2px"><sc-for list="{{ clcv.warnings }}" as="w" hint-placeholder-count="1"><div style="font-size:12px;color:var(--orange)">{{ w.text }}</div></sc-for></div></sc-if>
                <sc-if value="{{ clcv.hasSkipped }}" hint-placeholder-val="{{ false }}"><div data-clc="skipped" style="font-size:12px;color:var(--faint)">{{ clcv.skippedText }}</div></sc-if>
                <sc-if value="{{ clcv.hasRows }}" hint-placeholder-val="{{ true }}">
                  <div role="list" data-clc="rows" style="display:flex;flex-direction:column;gap:8px">
                    <sc-for list="{{ clcv.rows }}" as="r" hint-placeholder-count="3">
                      <div role="listitem" data-clc="row" data-id="{{ r.id }}" style="${CARD};display:flex;gap:12px;align-items:flex-start;padding:10px 12px">
                        <div style="${THUMB}">
                          <sc-if value="{{ r.hasPreview }}" hint-placeholder-val="{{ false }}"><img data-clc="preview" src="{{ r.preview }}" alt="" style="max-width:100%;max-height:100%;object-fit:contain"></sc-if>
                          <sc-if value="{{ r.noPreview }}" hint-placeholder-val="{{ true }}"><span style="font-size:11px;color:var(--faint)">{{ r.noPreviewText }}</span></sc-if>
                        </div>
                        <div style="flex:1 1 220px;min-width:0;display:flex;flex-direction:column;gap:3px">
                          <div style="${ROW}"><span data-clc="name" style="font-size:13px;word-break:break-all">{{ r.name }}</span><span style="font-size:11px;color:var(--faint)">{{ r.where }}</span></div>
                          <div data-clc="facts" style="font-size:12px;color:var(--muted)">{{ r.facts }}</div>
                          <sc-if value="{{ r.hasQuality }}" hint-placeholder-val="{{ false }}"><div style="font-size:11px;color:var(--faint)">{{ r.quality }} · {{ r.via }}</div></sc-if>
                          <sc-if value="{{ r.hasProblem }}" hint-placeholder-val="{{ false }}"><div data-clc="problem" style="font-size:12px;color:var(--orange)">{{ r.problemText }}</div></sc-if>
                          <sc-if value="{{ r.saved }}" hint-placeholder-val="{{ false }}"><div role="status" data-clc="saved" style="${ROW};font-size:12px;color:var(--green)"><span>{{ r.savedText }}</span><button type="button" data-clc="to-feed" onClick="{{ clcv.toFeed }}" style="${BTN}" ${BTN_HOVER}>Open the Feed</button></div></sc-if>
                          <sc-if value="{{ r.failed }}" hint-placeholder-val="{{ false }}"><div role="status" data-clc="failed" style="font-size:12px;color:var(--red)">{{ r.failedText }}</div></sc-if>
                        </div>
                        <button type="button" data-clc="save" onClick="{{ r.save }}" disabled="{{ !r.canSave }}" aria-busy="{{ r.saving }}" style="${BTN}" ${BTN_HOVER}>{{ r.saveLabel }}</button>
                      </div>
                    </sc-for>
                  </div>
                </sc-if>
              </div>
            </sc-if>
          </section>
        </sc-if>
`;
