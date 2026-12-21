// Бета-канал: страница /beta только для админа, с меткой «БЕТА».
// В бету пускаем только админа: до запуска игры проверяем сессию, остальных отправляем в /game
export const BETA_GATE = `<script>(function(){try{var s=localStorage.getItem("skyforge_text_rpg_session");
var bad=function(){location.replace("/game?nobeta=1")};if(!s){bad();return}
fetch("/api/auth/me",{headers:{Authorization:"Bearer "+s,Accept:"application/json"}}).then(function(r){return r.ok?r.json():null}).then(function(b){if(!b||b.role!=="admin")bad()}).catch(function(){});
}catch(e){location.replace("/game")}})();</script>
<style>#beta-flag{position:fixed;left:50%;top:max(6px,env(safe-area-inset-top));transform:translateX(-50%);z-index:99999;padding:3px 12px;border-radius:999px;background:#d23a36;color:#fff;font:800 12px system-ui,sans-serif;letter-spacing:.14em;pointer-events:none;box-shadow:0 0 0 2px #0b1214,0 0 14px rgba(210,58,54,.7)}
#beta-frame{position:fixed;inset:0;z-index:99998;pointer-events:none;box-shadow:inset 0 0 0 3px rgba(210,58,54,.85)}</style>`;

export function betaHtml(html) {
  const flag = '<div id="beta-flag">БЕТА-ВЕРСИЯ</div><div id="beta-frame"></div>';
  return html.replace(/<head([^>]*)>/i, (m) => m + BETA_GATE).replace(/<body([^>]*)>/i, (m) => m + flag);
}
