// Бета-канал: страница /beta только для админа, с меткой «БЕТА».
// В бету пускаем только админа: до запуска игры проверяем сессию, остальных отправляем в /game
export const BETA_GATE = `<script>(function(){try{var s=localStorage.getItem("skyforge_text_rpg_session");
var bad=function(){location.replace("/game")};if(!s){bad();return}
fetch("/api/auth/me",{headers:{Authorization:"Bearer "+s,Accept:"application/json"}}).then(function(r){return r.ok?r.json():null}).then(function(b){if(!b||b.role!=="admin")bad()}).catch(function(){});
}catch(e){location.replace("/game")}})();</script>
<style>#beta-flag{position:fixed;left:50%;top:max(4px,env(safe-area-inset-top));transform:translateX(-50%);z-index:99999;padding:2px 10px;border-radius:999px;background:#d23a36;color:#fff;font:700 11px system-ui,sans-serif;letter-spacing:.12em;pointer-events:none;box-shadow:0 0 0 1px #0b1214}</style>`;

export function betaHtml(html) {
  const flag = '<div id="beta-flag">БЕТА</div>';
  return html.replace(/<head([^>]*)>/i, (m) => m + BETA_GATE).replace(/<body([^>]*)>/i, (m) => m + flag);
}
