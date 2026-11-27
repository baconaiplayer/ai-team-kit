# office-hub：辦公室樓層管理

整棟虛擬辦公室大樓（所有專案）的樓層管理，跑在工作主機上、資料放工作主機自己的資料庫，**不放在任何專案裡**。
原本放在主專案後台的「辦公室樓層」那頁（樓層、代號、名稱、風格、接哪個專案、啟用停用、誰能進哪一層）改由這裡管。

- 程式：`packages/hub/`（純 Node http，沒有框架；`tsx` 跑 TypeScript）
- 資料表：`migrations/hub/0001_hub.sql`（schema `hub`）
- 指令：`node bin/office-hub.mjs <指令>`、`node bin/hub-register.mjs`、`node bin/office-hub.mjs setup`
- 部署範本：`packages/hub/deploy/`（launchd、Cloudflare Tunnel、hub.env、匯入設定、辦公室轉接層）
- 測試：`tests/hub.test.ts`、`tests/hubHttp.test.ts`

## 1. 管什麼

| 東西 | 規則 |
|---|---|
| 樓層 | 樓號 1～100（越大越高，第一個專案 100F，新專案往下數）；啟用中的樓號不能重複；`protected` 的那層不能停用（主專案） |
| 專案 | 一個專案最多一層樓；每個專案有自己的**樓層金鑰**（只在登記當下回一次，hub 存密文） |
| 帳號 | 另外一套，不用任何專案的後台帳號；密碼只存 scrypt 雜湊；新帳號、匯入的帳號都沒有密碼，用一次性連結自己設 |
| 誰能進哪一層 | 超管一律可進所有啟用中的樓層、可以改設定；其他帳號只看得到、進得去被勾的那幾層 |
| 決定人 | 每一層各自設；要先進得去那層；收回那層權限時決定人跟著拿掉 |
| 稽核 | 登入、登入失敗、登入鎖定、設定密碼、每一個改動、專案登記都記 `hub.audit_logs`（IP 只存雜湊） |

**各專案互相看不到**：`GET /api/floors` 只回這個人能進的樓層、只列那幾層的決定人；帳號名單只有超管看得到；
樓層通行證用那個專案自己的金鑰簽，A 專案拿到的金鑰驗不過、也簽不出 B 專案的通行證。

## 2. 登入與限流（照主專案後台的規則）

- 同一帳號連錯 5 次鎖 15 分鐘（成功歸零；鎖定中密碼對也擋）；同一 IP 一分鐘錯超過 10 次封 15 分鐘；IP 先看、帳號後看、只有失敗才計數。
- 帳號不存在與密碼錯一律「帳號或密碼錯誤」、一樣計數、一樣記「登入失敗」；鎖定回 429「登入失敗次數過多，請 15 分鐘後再試」，不透露剩幾次。
- 門檻是 `packages/hub/rules.ts` 開頭的常數。
- IP：經 Cloudflare Tunnel 進來的看 `cf-connecting-ip`；辦公室伺服器代使用者登入時帶 `X-Hub-Client: <HUB_CLIENT_KEY>`＋`X-Hub-Client-Ip: <使用者 IP>`，金鑰對才相信（不然全部辦公室使用者會共用一個 IP 被封）。
- session 是隨機字串，畫面用 HttpOnly＋SameSite=Lax cookie、辦公室伺服器用 `Authorization: Bearer`；資料庫只存 SHA-256，登出、停用帳號立刻失效。預設 12 小時（`HUB_SESSION_HOURS`）。
- 用 cookie 的寫入一定要 `application/json`、有 Origin 要同源（擋跨站送出）。

## 3. API

| 方法 路徑 | 誰 | 做什麼 |
|---|---|---|
| `POST /api/login` | 任何人 | `{username,password,mode?:'token'}` → cookie（畫面）或 `{token,expires_at,viewer}`（辦公室伺服器） |
| `POST /api/logout` | 登入 | 登出 |
| `POST /api/setup` | 拿到連結的人 | `{token,password}` 一次性連結設密碼（至少 10 字；用一次就失效；預設 72 小時） |
| `GET /api/me` | 登入 | `{viewer}` |
| `GET /api/floors` | 登入 | 見下 |
| `GET /api/admin/state`、`/api/admin/audit` | 超管 | 樓層、專案、帳號×樓層、決定人／稽核 |
| `POST /api/admin/floors`、`PATCH /api/admin/floors/<key>` | 超管 | 新增／改樓層（名稱、樓號、風格、接哪個專案、啟用） |
| `POST /api/admin/accounts`、`PATCH /api/admin/accounts/<id>`、`POST /api/admin/accounts/<id>/setup-link` | 超管 | 新增帳號（回一次性連結）、改暱稱／超管／停用、重發連結；不能拿掉自己的超管、至少留一位超管 |
| `PATCH /api/admin/access`、`/api/admin/deciders` | 超管 | `{account_id,floor_key,allow}`／`{account_id,floor_key,on}` |
| `POST /api/projects/register` | 服務金鑰（只收工作主機本機） | 專案登記，見第 4 節 |

`GET /api/floors` 回：

```json
{
  "viewer": { "username": "…", "nickname": "…", "is_super": false },
  "floors": [{
    "key": "…", "name": "…", "floor_no": 100, "style": "…", "project_key": "…", "can_enter": true,
    "endpoint": "https://…（那層辦公室資料的端點，專案登記時給的；沒有＝還沒接）",
    "deciders": [{ "username": "…", "nickname": "…" }], "is_decider": true,
    "floor_token": "hft1.…（10 分鐘，給那個專案的資料端點驗身分）"
  }],
  "issued_at": "…", "token_ttl_sec": 600
}
```

**樓層通行證**（`floor_token`）：HMAC-SHA256，金鑰＝那個專案的樓層金鑰；內容 `sub`（帳號）、`name`、`floor`、`project`、`decider`、`super`、`iat`、`exp`。
專案端驗：`import { officeHub } from '@baconaiplayer/ai-team-kit'; officeHub.verifyFloorToken(token, process.env.HUB_FLOOR_SECRET, { project: '<代號>' })`，回 claims 或 null。

## 4. 開新專案自動多一層

`npx ai-team-kit init` 做完會跑 `node bin/hub-register.mjs <代號> <名稱> --deciders <決定人> --secret-file ~/.ai-team-kit/<代號>/env`：

- 樓號：還沒被啟用中樓層用掉的最大號（第一個 100F、再來 99F…）；風格挑大樓裡還沒用過的（`DEFAULT_STYLES`）；要接手預留樓層傳 `takeover`。
- 決定人：hub 已經有的帳號才設（順便開放那層），沒有的回在 `deciders.unknown`。
- 樓層金鑰只在第一次登記回一次，寫進那個專案的金鑰檔 `HUB_FLOOR_SECRET=`（權限 600、在 repo 外）；再登記一次不重建、不再給（要換帶 `rotate_secret`）。
- **hub 沒開**（沒設 `HUB_URL`／連不上／5xx）：記待辦 `~/.ai-team-kit/hub-pending/<代號>.json`（不含金鑰），開專案照樣成功；hub 開了之後 `node bin/hub-register.mjs --flush` 一次補登記。
- 登記 API 只收工作主機本機：經 Tunnel 進來（帶 `cf-connecting-ip`）一律 404，Tunnel 設定也把 `/api/projects/` 擋在外面。

## 5. 辦公室（監控中心）改接 hub

現在辦公室向主專案後台要樓層（`/api/admin/office-floors`）、登入也走主專案後台。改成向 hub 要「有哪些樓層、你能進哪幾層」，主專案的資料照舊從主專案拿。
轉接層範本：`packages/hub/deploy/office-adapter.ts.template`（用 `packages/hub/client.ts` 的 `createHubClient`＋`resolveFloors`；只 import client.ts，不帶 pg）。

### 斷線退回（`resolveFloors`，有測試）

1. hub 回得到 → 用 hub 的清單，記住一份（不含通行證）
2. hub 回 401／403 → 不退回，請重新登入
3. hub 連不上（網路錯、逾時、5xx）→ 用最後一次記住的（七天內，`CACHE_MAX_AGE_MS`），標 stale
4. 沒記住或太舊 → 只給主專案那一層
5. 不管哪一種，主專案那層都保證在清單裡
6. 登入時 hub 連不上（不是密碼錯）→ 退回主專案自己的登入，只給主專案那層（session `src:'home'`）

記住的清單放在辦公室的 session cookie（`fl` 欄位）；辦公室跑在雲端函式上，沒有可寫的磁碟。

### 要改的檔（辦公室那個 repo，工作主機上線那天才改）

| 檔 | 怎麼改 |
|---|---|
| `lib/session.ts` | `Session` 多 `src?: 'hub'\|'home'`、`ht?: string`（hub session，用既有的 `sealToken` 封）、`fl?: FloorCache`；`lim` 改成「hub 不是超管」 |
| `app/api/auth/login/route.ts` | 改呼叫轉接層 `loginViaHub(username, password, ip, () => 主專案登入)`；hub 成功存 `ht`＋`fl`，hub 斷線才存主專案的後台憑證（`t`）。原本那段 IP 失敗計數可以拿掉（hub 有限流） |
| `app/api/auth/logout/route.ts` | 有 `ht` 就 `hub.logout(token)` |
| `lib/officeFloors.ts` | 換成轉接層：`fetchFloors` → `floorsForSession()`；`limCanEnter` → `canEnter(floorKey)`；`sessionAndToken` 照舊給主專案資料用 |
| `app/api/office/floors/route.ts` | 回 `floorsResponse()`；形狀照舊有 `key／name／floor_no／style／can_enter`，多 `endpoint／deciders／is_decider／floor_token／stale` |
| `lib/officeForward.ts`、`app/api/office/presence-token/route.ts` | 打主專案時：session `src:'hub'` 帶 `X-Hub-Floor-Token: <主專案那層的 floor_token>`；`src:'home'` 照舊帶主專案後台憑證 |
| `app/api/snapshot`、`app/api/office/live` | 只換 `limCanEnter` 的 import（判斷照轉接層） |
| `middleware.ts` | 不用改（照 session 擋）；`lim` 的意思改成「hub 不是超管」 |
| `components/Office.tsx` | 不用改；樓層選單照 `can_enter`。stale 時可在樓層標題旁加一個「離線」小字 |

主專案後台要配合的（同一天）：辦公室打的那幾支 office API 多收 `X-Hub-Floor-Token`（用 `HUB_FLOOR_SECRET` 驗、`project` 要是自己、`sub` 對到後台帳號），對到就當那位帳號（決定人照 claims 的 `decider`）；
樓層與「誰能進」改以 hub 為準，原本「其他設定 → 辦公室樓層」那頁與 `/api/admin/office-floors` 的寫入拿掉（讀的那支可以留到辦公室改完再刪）。
董事即時同步的私有頻道（各專案自己的 Realtime 權限）照舊由主專案發憑證，`office_floors` claims 改用 hub 清單裡能進的樓層。

## 6. 安裝（工作主機上）

```bash
cd ~/ai-team-kit && npm ci
node bin/office-hub.mjs setup --hostname <hub 網域> --apply   # 產 ~/.ai-team-kit/hub.env（亂數金鑰）、常駐服務（macOS／Linux／Windows）、Tunnel 設定；不載入
# 1. 資料庫：工作主機本機 Postgres 或本機 Supabase（不要用任何專案的資料庫）
#    建一個資料庫 office_hub，連線填進 ~/.ai-team-kit/hub.env 的 HUB_DATABASE_URL
#    （要用非 postgres 的角色：CREATE ROLE office_hub NOLOGIN; CREATE ROLE <登入角色> LOGIN PASSWORD '…' IN ROLE office_hub; 再跑 migrate，GRANT 會自動給 office_hub）
set -a; . ~/.ai-team-kit/hub.env; set +a
node bin/office-hub.mjs migrate
# 2. 先在本機試：
node bin/office-hub.mjs serve &           # http://127.0.0.1:8787
curl -s 127.0.0.1:8787/healthz
# 3. 匯入主專案的樓層與董事（見第 7 節），或沒有要匯入就建第一位超管：
node bin/office-hub.mjs bootstrap <帳號> <暱稱>   # 印一次性設定連結
# 4. 常駐（要老闆說才載）：
launchctl bootstrap gui/$(id -u) ~/.ai-team-kit/office-hub/local.aiteam.office-hub.plist
# 5. 對外：Cloudflare Tunnel（工作主機不開對外埠；hub 只聽 127.0.0.1）
cloudflared tunnel login && cloudflared tunnel create office-hub && cloudflared tunnel route dns office-hub <hub 網域>
node bin/office-hub.mjs setup --hostname <hub 網域> --tunnel-id <id> --apply   # 重產 cloudflared.yml（hub.env 已經有不會動）
cloudflared --config ~/.ai-team-kit/office-hub/cloudflared.yml tunnel run    # 或 cloudflared service install 常駐
# 6. 之前開的專案補登記：
node bin/hub-register.mjs --flush
```

要不要再加一層 Cloudflare Access（Zero Trust 登入）由老闆決定；hub 本身就要登入，管理 API 只給超管。
記錄在 `~/.ai-team-kit/office-hub/logs/`；停用 `launchctl bootout gui/$(id -u)/local.aiteam.office-hub`。

## 7. 匯入主專案現有的樓層與帳號

```bash
cp packages/hub/deploy/import.config.example.json ~/.ai-team-kit/office-hub/import.json   # 表名照主專案
export HUB_IMPORT_SOURCE_URL='<主專案資料庫連線>'      # 只讀：整段 BEGIN READ ONLY、最後 ROLLBACK，密碼雜湊不讀
export HUB_IMPORT_ACCOUNTS='<董事帳號，逗號分隔>'
export HUB_IMPORT_DECIDERS='<決定人帳號，逗號分隔>'     # "*"＝每一個有專案的樓層
export HUB_IMPORT_PROTECTED='<主專案那層的代號>'
node bin/office-hub.mjs import-read ~/.ai-team-kit/office-hub/import.json ~/.ai-team-kit/office-hub/import-out.json
node bin/office-hub.mjs import ~/.ai-team-kit/office-hub/import-out.json            # 乾跑
node bin/office-hub.mjs import ~/.ai-team-kit/office-hub/import-out.json --apply    # 印每人的一次性連結＋主專案的樓層金鑰（只這一次）
```

- 帳號一律沒有密碼、每人一個一次性設定連結（72 小時）；來源是超管角色的變 hub 超管。
- 主專案的樓層金鑰放進主專案的後台環境變數 `HUB_FLOOR_SECRET`（第 5 節要用）。
- 匯入檔裡沒有任何密碼或金鑰，用完可以刪。
