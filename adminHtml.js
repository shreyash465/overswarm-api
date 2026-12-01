// Mobile-friendly Aenrox Studios Admin Console for OVERSWARM (zero external dependencies)
const ADMIN_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0">
  <title>OVERSWARM Admin — Aenrox Studios</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: linear-gradient(160deg, #040d1a 0%, #071936 55%, #0e3a5c 100%);
      color: #FFF;
      min-height: 100vh;
      padding: 16px;
    }
    .wrap { max-width: 820px; margin: 0 auto; }
    .header {
      display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;
      background: rgba(8, 19, 40, 0.85); border: 1.5px solid rgba(34, 211, 238, 0.45);
      border-radius: 18px; padding: 14px 16px; margin-bottom: 14px;
    }
    .title { font-size: 18px; font-weight: 900; color: #22d3ee; letter-spacing: 1px; }
    .sub { font-size: 11px; color: #bae6fd; font-weight: 700; letter-spacing: 0.8px; }
    .card {
      background: rgba(11, 25, 52, 0.88); border: 1.5px solid rgba(255,255,255,0.16);
      border-radius: 18px; padding: 14px; margin-bottom: 12px;
    }
    .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    input, button {
      font-family: inherit; border-radius: 12px; border: 1.5px solid rgba(255,255,255,0.22);
      padding: 10px 12px; font-size: 13px; outline: none;
    }
    input { background: rgba(255,255,255,0.1); color: #FFF; flex: 1; min-width: 120px; }
    input::placeholder { color: rgba(255,255,255,0.5); }
    button {
      background: linear-gradient(180deg, #22d3ee, #0284c7); color: #041224; font-weight: 900;
      cursor: pointer; border-color: rgba(255,255,255,0.4); white-space: nowrap;
    }
    button.green { background: linear-gradient(180deg, #4ade80, #16a34a); color: #052e16; }
    button.gold { background: linear-gradient(180deg, #fde047, #eab308); color: #451a03; }
    button.dark { background: rgba(255,255,255,0.12); color: #fff; }
    button:active { transform: scale(0.97); }
    .user-card {
      background: rgba(255,255,255,0.06); border: 1px solid rgba(34,211,238,0.28);
      border-radius: 16px; padding: 12px; margin-bottom: 10px;
    }
    .u-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
    .u-name { font-size: 15px; font-weight: 900; color: #fde047; }
    .u-meta { font-size: 11.5px; color: #bae6fd; margin: 6px 0 8px; line-height: 1.5; }
    .pill {
      display: inline-block; background: rgba(0,0,0,0.4); border: 1px solid rgba(255,255,255,0.18);
      border-radius: 999px; padding: 3px 9px; font-size: 11px; font-weight: 800; margin: 2px 4px 2px 0;
    }
    .quick-btns { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
    .quick-btns button { padding: 7px 10px; font-size: 11.5px; }
    .status { font-size: 12px; font-weight: 800; color: #86efac; margin-top: 8px; min-height: 16px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="header">
      <div>
        <div class="title">⚡ OVERSWARM ADMIN PORTAL</div>
        <div class="sub">AENROX STUDIOS · PLAYER ACCOUNTS, CLOUD SAVES &amp; GIFTS (overswarm_db)</div>
      </div>
      <div id="storageBadge" class="pill">PostgreSQL</div>
    </div>

    <div id="loginBox" class="card">
      <div class="sub" style="margin-bottom:8px;">ENTER ADMIN SECRET KEY</div>
      <div class="row">
        <input id="adminKeyInput" type="password" placeholder="Admin Secret (default: aenrox2026)">
        <button onclick="unlockAdmin()">Unlock Portal</button>
      </div>
      <div id="loginErr" class="status" style="color:#fda4af;"></div>
    </div>

    <div id="adminBody" style="display:none;">
      <div class="card">
        <div class="sub" style="margin-bottom:8px;">GLOBAL COIN GIFT BROADCAST (TO ALL PLAYERS)</div>
        <div class="row" style="margin-bottom:8px;">
          <input id="bcCoins" type="number" placeholder="Coins e.g. 500" value="500">
          <input id="bcMsg" type="text" placeholder="Gift note" value="Commander Supply Drop from Aenrox Studios!">
          <button class="gold" onclick="broadcastGift()">🎁 Gift All Commanders</button>
        </div>
        <div id="globalStatus" class="status"></div>
      </div>

      <div class="card">
        <div class="row">
          <input id="searchInput" type="text" placeholder="Search commander username or email..." oninput="loadUsers()">
          <button class="dark" onclick="loadUsers()">↻ Refresh</button>
        </div>
      </div>

      <div id="usersList"></div>
    </div>
  </div>

  <script>
    let adminKey = localStorage.getItem('overswarm_admin_key') || '';
    if (adminKey) {
      document.getElementById('adminKeyInput').value = adminKey;
      unlockAdmin();
    }

    async function unlockAdmin() {
      adminKey = document.getElementById('adminKeyInput').value.trim();
      if (!adminKey) return;
      const res = await fetch('/api/admin/users', { headers: { 'x-admin-key': adminKey } });
      if (!res.ok) {
        document.getElementById('loginErr').textContent = 'Invalid admin secret key.';
        return;
      }
      localStorage.setItem('overswarm_admin_key', adminKey);
      document.getElementById('loginBox').style.display = 'none';
      document.getElementById('adminBody').style.display = 'block';
      const data = await res.json();
      document.getElementById('storageBadge').textContent = 'POSTGRES (overswarm_db) • ' + data.users.length + ' Players';
      renderUsers(data.users);
    }

    async function loadUsers() {
      const q = encodeURIComponent(document.getElementById('searchInput').value.trim());
      const res = await fetch('/api/admin/users?q=' + q, { headers: { 'x-admin-key': adminKey } });
      if (!res.ok) return;
      const data = await res.json();
      document.getElementById('storageBadge').textContent = 'POSTGRES (overswarm_db) • ' + data.users.length + ' Players';
      renderUsers(data.users);
    }

    async function grant(username, payload) {
      const msg = prompt('Optional gift message for ' + username + ':', payload.message || 'Gift from Aenrox Admin!');
      if (msg === null) return;
      payload.message = msg;
      const res = await fetch('/api/admin/users/' + encodeURIComponent(username) + '/grant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': adminKey },
        body: JSON.stringify(payload)
      });
      if (res.ok) loadUsers();
      else alert('Failed updating commander');
    }

    async function resetPwd(username) {
      const np = prompt('Enter new password for ' + username + ' (min 4 chars):');
      if (!np || np.length < 4) return;
      const res = await fetch('/api/admin/users/' + encodeURIComponent(username) + '/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': adminKey },
        body: JSON.stringify({ newPassword: np })
      });
      if (res.ok) alert('Password updated for ' + username);
    }

    async function broadcastGift() {
      const payload = {
        addCoins: parseInt(document.getElementById('bcCoins').value || '0', 10) || 0,
        message: document.getElementById('bcMsg').value.trim() || 'Gift from Aenrox Studios!'
      };
      const res = await fetch('/api/admin/broadcast-gift', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': adminKey },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const d = await res.json();
        document.getElementById('globalStatus').textContent = 'Sent gift to ' + d.updatedCount + ' commanders!';
        loadUsers();
      }
    }

    function renderUsers(users) {
      const box = document.getElementById('usersList');
      if (!users.length) {
        box.innerHTML = '<div class="card">No commander accounts registered yet.</div>';
        return;
      }
      box.innerHTML = users.map(u => {
        const maxLvl = (u.stats && u.stats.maxUnlocked) || u.level || 1;
        const up = u.upgrades || {};
        return \`
        <div class="user-card">
          <div class="u-top">
            <div class="u-name">🎖️ \${u.username} <span style="opacity:.7;font-size:12px;">(\${u.email || ''})</span></div>
            <span class="pill">Stage \${u.level || 1} (Max \${maxLvl}/1000)</span>
          </div>
          <div class="u-meta">
            <span class="pill">🪙 \${u.coins || 0} Coins</span>
            <span class="pill">👥 Squad Lv\${up.startSquad || 0}</span>
            <span class="pill">⚡ Rate Lv\${up.fireRate || 0}</span>
            <span class="pill">💥 Power Lv\${up.power || 0}</span>
            \${(u.pendingGifts && u.pendingGifts.length) ? \`<span class="pill" style="border-color:#4ade80;color:#86efac;">🎁 \${u.pendingGifts.length} Pending</span>\` : ''}
          </div>
          <div class="quick-btns">
            <button class="gold" onclick="grant('\${u.username}', {addCoins:1000, message:'+1000 VIP Coins from Aenrox!'})">+1,000 🪙</button>
            <button class="gold" onclick="grant('\${u.username}', {addCoins:10000, message:'+10,000 Mega Coins from Aenrox!'})">+10,000 🪙</button>
            <button class="green" onclick="grant('\${u.username}', {setMaxUnlocked:100, message:'Stages 1-100 Unlocked by Admin!'})">Unlock Lv 100</button>
            <button class="green" onclick="grant('\${u.username}', {setMaxUnlocked:1000, message:'All 1,000 Stages Unlocked by Admin!'})">Unlock Lv 1000</button>
            <button class="dark" onclick="resetPwd('\${u.username}')">Reset Pass</button>
          </div>
        </div>\`;
      }).join('');
    }
  </script>
</body>
</html>`;

module.exports = { ADMIN_HTML };
