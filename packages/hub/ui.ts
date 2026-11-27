/**
 * office-hub 的畫面（一支 HTML、原生 JS，不用框架）。版型照原本後台「辦公室樓層」那頁：
 * 樓層表（樓號、代號、名稱、風格、專案、啟用）＋新增樓層＋帳號×樓層勾選表（★＝決定人）＋新增帳號＋稽核。
 * 只有超管能改；其他帳號只看到自己能進的樓層。
 */
const CSS = `
:root{--bg:#f6f7f9;--card:#fff;--text:#1f2329;--sub:#6b7280;--line:#e5e7eb;--pri:#2563eb;--pri-d:#1d4ed8;--ok:#16a34a;--bad:#dc2626;--chip:#eef2ff}
@media (prefers-color-scheme:dark){:root{--bg:#0f1115;--card:#171a21;--text:#e5e7eb;--sub:#9ca3af;--line:#2a2f3a;--pri:#3b82f6;--pri-d:#2563eb;--chip:#1e2540}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 -apple-system,"PingFang TC","Noto Sans TC",sans-serif}
header{display:flex;align-items:center;justify-content:space-between;padding:12px 20px;background:var(--card);border-bottom:1px solid var(--line)}
header h1{font-size:16px;margin:0}main{max-width:1100px;margin:0 auto;padding:16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;margin-bottom:16px;overflow-x:auto}
.card h2{font-size:15px;margin:0 0 12px}table{width:100%;border-collapse:collapse}th,td{padding:8px 6px;border-bottom:1px solid var(--line);text-align:left;white-space:nowrap}
th{color:var(--sub);font-weight:500;font-size:13px}input,select{font:inherit;padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--text)}
button{font:inherit;padding:6px 12px;border-radius:8px;border:0;cursor:pointer;background:var(--chip);color:var(--text)}button.pri{background:var(--pri);color:#fff}button.pri:hover{background:var(--pri-d)}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.sub{color:var(--sub);font-size:12px}.err{color:var(--bad)}.okc{color:var(--ok)}
.login{max-width:340px;margin:12vh auto}.login input{width:100%;margin-bottom:10px}.login button{width:100%}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px}.on{background:var(--ok)}.off{background:var(--sub)}
.star{cursor:pointer;opacity:.25}.star.y{opacity:1;color:#f59e0b}.link{word-break:break-all;background:var(--chip);padding:8px;border-radius:8px;margin-top:8px}
`

const SCRIPT = `
const $=(s)=>document.querySelector(s);const esc=(s)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
async function api(m,u,b){const r=await fetch(u,{method:m,headers:{'Content-Type':'application/json'},body:b?JSON.stringify(b):undefined,credentials:'same-origin'});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||('錯誤 '+r.status));return j}
function msg(t,bad){const e=$('#msg');e.textContent=t;e.className=bad?'err':'okc';if(t)setTimeout(()=>{if(e.textContent===t)e.textContent=''},4000)}
async function boot(){try{const {viewer}=await api('GET','/api/me');$('#who').innerHTML=esc(viewer.nickname||viewer.username)+(viewer.isSuper?'（超管）':'')+' <button id="out">登出</button>';$('#out').onclick=async()=>{await api('POST','/api/logout');location.reload()};viewer.isSuper?await adminView():await mineView()}catch(e){loginView()}}
function loginView(){$('#app').innerHTML='<div class="card login"><h2>登入樓層管理</h2><input id="u" placeholder="帳號" autocomplete="username"><input id="p" type="password" placeholder="密碼" autocomplete="current-password"><button class="pri" id="go">登入</button><p id="le" class="err"></p></div>';const go=async()=>{try{await api('POST','/api/login',{username:$('#u').value,password:$('#p').value});location.reload()}catch(e){$('#le').textContent=e.message}};$('#go').onclick=go;$('#p').onkeydown=(e)=>{if(e.key==='Enter')go()}}
async function mineView(){const {floors}=await api('GET','/api/floors');$('#app').innerHTML='<div class="card"><h2>你能進的樓層</h2><table><tr><th>樓層</th><th>名稱</th><th>決定人</th></tr>'+floors.map(f=>'<tr><td>'+f.floor_no+'F</td><td>'+esc(f.name)+'</td><td>'+esc(f.deciders.map(d=>d.nickname||d.username).join('、'))+'</td></tr>').join('')+'</table></div>'}
let S=null;
async function adminView(){S=await api('GET','/api/admin/state');const st=S.styles.map(s=>'<option>'+esc(s)+'</option>').join('');const pj='<option value="">（不接）</option>'+S.projects.map(p=>'<option value="'+esc(p.key)+'">'+esc(p.name)+'（'+esc(p.key)+'）</option>').join('');
const fl=S.floors.map(f=>'<tr><td><input data-f="'+esc(f.key)+'" data-k="floor_no" type="number" min="1" max="100" value="'+f.floor_no+'" style="width:70px">F</td><td>'+esc(f.key)+'</td><td><input data-f="'+esc(f.key)+'" data-k="name" value="'+esc(f.name)+'" maxlength="30"></td><td><select data-f="'+esc(f.key)+'" data-k="style">'+S.styles.map(s=>'<option'+(s===f.style?' selected':'')+'>'+esc(s)+'</option>').join('')+'</select></td><td><select data-f="'+esc(f.key)+'" data-k="project_key">'+pj.replace('value="'+esc(f.project_key||'')+'"','value="'+esc(f.project_key||'')+'" selected')+'</select></td><td><label><input type="checkbox" data-f="'+esc(f.key)+'" data-k="active"'+(f.active?' checked':'')+(f.protected?' disabled title="這一層不能停用"':'')+'> 啟用</label></td></tr>').join('');
const act=S.floors.filter(f=>f.active);
const ac=S.accounts.map(a=>'<tr><td><span class="dot '+(a.status==='active'?'on':'off')+'"></span>'+esc(a.nickname||a.username)+'<div class="sub">'+esc(a.username)+(a.password_set?'':'・還沒設密碼')+'</div></td><td><label><input type="checkbox" data-a="'+a.id+'" data-k="is_super"'+(a.is_super?' checked':'')+'> 超管</label></td>'+act.map(f=>{const has=a.is_super||a.floors.includes(f.key);const dec=a.decides.includes(f.key);return '<td><input type="checkbox" data-acc="'+a.id+'" data-fl="'+esc(f.key)+'"'+(has?' checked':'')+(a.is_super?' disabled title="超管一律可進"':'')+'> <span class="star'+(dec?' y':'')+'" data-dec="'+a.id+'" data-fl="'+esc(f.key)+'" title="決定人">★</span></td>'}).join('')+'<td><button data-link="'+a.id+'">設定密碼連結</button> <button data-st="'+a.id+'" data-to="'+(a.status==='active'?'disabled':'active')+'">'+(a.status==='active'?'停用':'啟用')+'</button></td></tr>').join('');
$('#app').innerHTML='<p id="msg"></p><div class="card"><h2>樓層</h2><table><tr><th>樓層</th><th>代號</th><th>名稱</th><th>風格</th><th>接哪個專案</th><th>狀態</th></tr>'+fl+'</table><div class="row" style="margin-top:12px"><input id="nk" placeholder="代號（小寫英數）" style="width:150px"><input id="nn" placeholder="名稱" maxlength="30"><input id="nf" type="number" min="1" max="100" placeholder="樓號" style="width:80px"><select id="ns">'+st+'</select><select id="np">'+pj+'</select><button class="pri" id="addf">新增樓層</button></div></div>'
+'<div class="card"><h2>帳號 × 樓層</h2><p class="sub">勾＝能進那一層；★＝那一層的決定人（要先能進）。超管一律能進所有樓層。</p><table><tr><th>帳號</th><th>超管</th>'+act.map(f=>'<th>'+f.floor_no+'F '+esc(f.name)+'</th>').join('')+'<th></th></tr>'+ac+'</table><div class="row" style="margin-top:12px"><input id="au" placeholder="帳號（小寫英數）" style="width:160px"><input id="an" placeholder="暱稱" maxlength="30"><label><input type="checkbox" id="as"> 超管</label><button class="pri" id="adda">新增帳號</button></div><div id="lnk"></div></div>'
+'<div class="card"><h2>稽核紀錄</h2><div id="aud" class="sub">載入中…</div></div>';
document.querySelectorAll('[data-f]').forEach(el=>el.onchange=async()=>{const k=el.dataset.k;const v=k==='active'?el.checked:k==='floor_no'?Number(el.value):el.value;try{await api('PATCH','/api/admin/floors/'+el.dataset.f,{[k]:k==='project_key'&&!v?null:v});msg('已儲存');}catch(e){msg(e.message,1);adminView()}});
document.querySelectorAll('[data-acc]').forEach(el=>el.onchange=async()=>{try{await api('PATCH','/api/admin/access',{account_id:Number(el.dataset.acc),floor_key:el.dataset.fl,allow:el.checked});msg('已儲存');adminView()}catch(e){msg(e.message,1);adminView()}});
document.querySelectorAll('[data-dec]').forEach(el=>el.onclick=async()=>{try{await api('PATCH','/api/admin/deciders',{account_id:Number(el.dataset.dec),floor_key:el.dataset.fl,on:!el.classList.contains('y')});msg('已儲存');adminView()}catch(e){msg(e.message,1)}});
document.querySelectorAll('[data-a]').forEach(el=>el.onchange=async()=>{try{await api('PATCH','/api/admin/accounts/'+el.dataset.a,{is_super:el.checked});msg('已儲存');adminView()}catch(e){msg(e.message,1);adminView()}});
document.querySelectorAll('[data-st]').forEach(el=>el.onclick=async()=>{try{await api('PATCH','/api/admin/accounts/'+el.dataset.st,{status:el.dataset.to});adminView()}catch(e){msg(e.message,1)}});
document.querySelectorAll('[data-link]').forEach(el=>el.onclick=async()=>{try{const r=await api('POST','/api/admin/accounts/'+el.dataset.link+'/setup-link');showLink(r.setup)}catch(e){msg(e.message,1)}});
$('#addf').onclick=async()=>{try{await api('POST','/api/admin/floors',{key:$('#nk').value.trim(),name:$('#nn').value.trim(),floor_no:Number($('#nf').value),style:$('#ns').value,project_key:$('#np').value||null});adminView()}catch(e){msg(e.message,1)}};
$('#adda').onclick=async()=>{try{const r=await api('POST','/api/admin/accounts',{username:$('#au').value.trim(),nickname:$('#an').value.trim(),is_super:$('#as').checked});await adminView();showLink(r.setup)}catch(e){msg(e.message,1)}};
api('GET','/api/admin/audit?limit=50').then(r=>{$('#aud').innerHTML='<table>'+r.rows.map(x=>'<tr><td>'+esc(new Date(x.at).toLocaleString('zh-TW'))+'</td><td>'+esc(x.actor)+'</td><td>'+esc(x.action)+'</td><td>'+esc(x.target||'')+'</td></tr>').join('')+'</table>'}).catch(()=>{})}
function showLink(s){const u=s.url||(location.origin+'/setup?t='+s.token);$('#lnk').innerHTML='<div class="link">一次性設定密碼連結（只顯示這一次，'+esc(new Date(s.expires_at).toLocaleString('zh-TW'))+' 前有效）：<br>'+esc(u)+'</div>'}
boot();
`

const SETUP = `
const $=(s)=>document.querySelector(s);const t=new URLSearchParams(location.search).get('t')||'';
$('#go').onclick=async()=>{const a=$('#p1').value,b=$('#p2').value;if(a!==b){$('#e').textContent='兩次密碼不一樣';return}
const r=await fetch('/api/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:t,password:a})});const j=await r.json().catch(()=>({}));
if(!r.ok){$('#e').textContent=j.error||'設定失敗';return}$('#box').innerHTML='<h2>設定好了</h2><p>帳號 '+String(j.username).replace(/[<>&]/g,'')+' 可以登入了。</p><a href="/">去登入</a>'};
`

const page = (title: string, body: string, script: string) =>
  `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${title}</title><style>${CSS}</style></head><body>${body}<script>${script}</script></body></html>`

export const adminPage = () => page('樓層管理', '<header><h1>辦公室樓層管理</h1><div id="who" class="sub"></div></header><main id="app"></main>', SCRIPT)
export const setupPage = () => page('設定密碼', '<main><div class="card login" id="box"><h2>設定密碼</h2><input id="p1" type="password" placeholder="新密碼（至少 10 個字）" autocomplete="new-password"><input id="p2" type="password" placeholder="再輸入一次" autocomplete="new-password"><button class="pri" id="go">設定</button><p id="e" class="err"></p></div></main>', SETUP)
