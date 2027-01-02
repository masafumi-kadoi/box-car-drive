// Google の Photorealistic 3D Tiles(Map Tiles API)の入口と、無料枠を守るための回数管理
// 課金の1カウントは root.json の取得1回だけ。その後のタイルは約3時間、数えられない
import { store } from './store.js';

// 太平洋時間の日付。Google の日次クォータはこの時間の0時に戻る
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' });
const pacificDay = (t = Date.now()) => fmt.format(t);
export function untilReset() { // 次に回数が戻る時刻を、見ている人の時刻で返す
  const today = pacificDay(); let t = Math.ceil(Date.now() / 3600e3) * 3600e3;
  while (pacificDay(t) === today) t += 3600e3;
  return new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(t);
}

// この端末での起動回数。本当の上限は Google Cloud 側のクォータで、これは手前で止めるための予備
let memory = null;
export const usage = {
  DAY: 25, MONTH: 775, // Google Cloud 側のクォータ(1日25回)に合わせる。25回 × 31日 = 775回
  now() {
    const date = pacificDay(); let u = memory;
    try { u = JSON.parse(store.get('boxdrive.google')) || memory; } catch {}
    u = u && typeof u === 'object' ? u : {};
    return { date, day: u.date === date ? u.day | 0 : 0, month: String(u.date).slice(0, 7) === date.slice(0, 7) ? u.month | 0 : 0 };
  },
  save(u) { memory = u; store.set('boxdrive.google', JSON.stringify(u)); },
  add() { const u = this.now(); u.day++; u.month++; this.save(u); },
  fillDay() { const u = this.now(); u.day = Math.max(u.day, this.DAY); this.save(u); },
  blocked() {
    const u = this.now();
    if (u.month >= this.MONTH) return 'Googleの地図は、この端末での今月の上限に達しました。';
    if (u.day >= this.DAY) return `Googleの地図は、今日の上限に達しました。${untilReset()}ごろに戻ります。`;
    return '';
  },
};

function explain(status, error) {
  const reason = error?.details?.map(d => d.reason).find(Boolean) || '', text = `${reason} ${error?.message || ''}`;
  if (status === 429 || /quota|RATE_LIMIT/i.test(text)) { if (/day/i.test(JSON.stringify(error))) usage.fillDay(); return `Googleの地図は、今日の上限に達しました。${untilReset()}ごろに戻ります。`; }
  if (/API_KEY_INVALID|key not valid|expired/i.test(text)) return 'Google Maps の APIキーが正しくありません。';
  if (/REFERRER|referer/i.test(text)) return 'このAPIキーは、このページのURLでは使えない設定です(ウェブサイトの制限)。';
  if (/BILLING|billing/.test(text)) return 'Google Cloud の請求先が設定されていません。';
  if (/SERVICE_DISABLED|SERVICE_BLOCKED|has not been used|blocked/i.test(text)) return 'このAPIキーでは Map Tiles API が使えません(APIの有効化か、APIの制限)。';
  return `Googleの地図を開けませんでした(エラー ${status})。`;
}

// root.json だけ自前で取得して、失敗の理由を日本語にする。残りは標準の認証処理に任せる
export class GoogleRoot {
  static URL = 'https://tile.googleapis.com/v1/3dtiles/root.json';
  constructor(base) { this.base = base; this.name = base.name; }
  init(tiles) { this.base.init(tiles); }
  getAttributions(target) { this.base.getAttributions(target); }
  dispose() { this.base.dispose(); }
  async fetchData(url, options) {
    const { auth, apiToken } = this.base;
    if (auth.sessionToken) return this.base.fetchData(url, options);
    let res;
    try { res = await fetch(`${GoogleRoot.URL}?key=${encodeURIComponent(apiToken)}`, options); } catch { throw new Error('Googleの地図に接続できませんでした。'); }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(explain(res.status, json.error));
    auth.sessionToken = JSON.stringify(json).match(/[?&]session=([^"&]+)/)?.[1] ?? null;
    if (!auth.sessionToken) throw new Error('Googleの地図を開けませんでした。');
    return json;
  }
}
