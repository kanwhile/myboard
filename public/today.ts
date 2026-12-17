import { hl, pageHead } from "./kit.ts";

/**
 * หน้า "วันนี้" (spec "หน้า วันนี้"). A placeholder until redesign ticket 04
 * builds the brief; `#/` still opens the old first page meanwhile.
 */

const DAY = new Intl.DateTimeFormat("th-TH", { weekday: "long", day: "numeric", month: "long" });

function renderToday(): string {
  return `
    <div class="page">
      ${pageHead({
        eyebrow: DAY.format(new Date()),
        title: `หน้า ${hl("sun", "วันนี้")} กำลังมา`,
        lede: "ระหว่างนี้ดูเรื่องที่รอคุณและภาพรวมของทุกระบบได้จากเมนูด้านบน",
      })}
      <div class="row">
        <wa-button href="#/inbox" variant="brand">ไปที่รอคุณ</wa-button>
        <wa-button href="#/overview" appearance="outlined">ดูทุกระบบ</wa-button>
      </div>
    </div>`;
}

export const todayViews = [{ id: "today", label: "วันนี้", render: renderToday }];
