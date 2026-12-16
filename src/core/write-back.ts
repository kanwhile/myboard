import type { RequestOption } from "./request-domain.ts";

/**
 * Read the ก / ข / ค options pick-task writes under `## รอเจ้าของตัดสิน`.
 *
 * An option is a line that starts (after an optional `-` / `*` bullet or `**`)
 * with one Thai consonant or Latin letter followed by `.` or `)`:
 * `ก. ตอบผลเดิม`, `- ข) ตอบ 409`, `**C.** …`. The recommended one says
 * แนะนำ / recommended on its line (not ไม่แนะนำ), or a separate line names
 * its letter: `แนะนำ: ข`. Fewer than two options → none (free-text answer).
 */

const OPTION_LINE = /^\s*(?:[-*+]\s+)?(?:\*\*)?([ก-ฮA-Za-z])(?:\*\*)?\s*([.)])(?:\*\*)?\s+(.+)$/;
const RECOMMENDED = /(?<!ไม่\s*)แนะนำ|(?<!not\s+)recommended/i;
const RECOMMENDED_TAG = /\s*[([]\s*(?:แนะนำ|recommended)[^)\]]*[)\]]/gi;
const RECOMMEND_LINE =
  /^\s*(?:[-*+]\s+)?(?:\*\*)?(?:แนะนำ|recommended)(?:\*\*)?\s*[:：]?\s*(?:ทาง|ข้อ|ตัวเลือก|option)?\s*([ก-ฮA-Za-z])(?=$|[\s.):])/i;

const MAX_OPTIONS = 20;
const MAX_LABEL = 300;

export function parseOptions(body: string): RequestOption[] {
  const options: (RequestOption & { key: string })[] = [];
  let named: string | null = null;
  for (const line of body.split(/\r?\n/)) {
    const rec = RECOMMEND_LINE.exec(line);
    if (rec) {
      named ??= rec[1]!.toUpperCase();
      continue;
    }
    const m = OPTION_LINE.exec(line);
    if (!m) continue;
    const rest = m[3]!.replace(/\*\*/g, "");
    const recommended = RECOMMENDED.test(rest);
    const label = `${m[1]}${m[2]} ${rest.replace(RECOMMENDED_TAG, "").trim()}`;
    options.push({ key: m[1]!.toUpperCase(), label: label.slice(0, MAX_LABEL), recommended });
  }
  if (options.length < 2) return [];
  const list = options.slice(0, MAX_OPTIONS);
  let picked = list.findIndex((o) => o.recommended);
  if (picked < 0 && named) picked = list.findIndex((o) => o.key === named);
  return list.map((o, i) => ({ label: o.label, recommended: i === picked }));
}
