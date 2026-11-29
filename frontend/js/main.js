// Точка входа

document.addEventListener("DOMContentLoaded", () => {
  UI.init();

  // Проверяем, есть ли сохранение
  const hasSave = localStorage.getItem("skyforge_text_rpg_save");
  if (hasSave) {
    document.getElementById("btn-continue").style.display = "inline-block";
  }
});
