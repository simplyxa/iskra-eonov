// Аватары игроков: по 3 портрета на каждый класс и пол.
// Id аватара: "<класс>_<m|f>_<1..3>", файл /art/avatar_<id>.webp.
export const AVATAR_CLASSES = ["guardian", "void_herald", "dawn_blade", "star_priest", "ether_shadow"];
export const AVATAR_VARIANTS = 3;

export function genderKey(gender) {
  return gender === "female" || gender === "f" ? "f" : "m";
}

export function avatarOptions(classId, gender) {
  if (!AVATAR_CLASSES.includes(classId)) return [];
  const g = genderKey(gender);
  return Array.from({ length: AVATAR_VARIANTS }, (_, i) => `${classId}_${g}_${i + 1}`);
}

export function defaultAvatar(classId, gender) {
  return avatarOptions(classId, gender)[0] || null;
}

// Аватар разрешён, только если он из набора класса и пола героя.
export function avatarAllowed(id, classId, gender) {
  return typeof id === "string" && avatarOptions(classId, gender).includes(id);
}

// Рамки портрета (как AVATAR_FRAMES на клиенте); неизвестная или пустая — «base».
export const AVATAR_FRAME_IDS = ["base", "ether", "ember", "gem", "arena_bronze", "arena_silver", "arena_gold", "arena_champion", "raid_kronos", "newyear"];
export function resolveFrame(id) {
  return AVATAR_FRAME_IDS.includes(id) ? id : "base";
}
// av_frame = data->player->frame
export function rowFrame(r) {
  return r && r.av_class ? resolveFrame(r.av_frame) : null;
}
export function playerFrame(p) {
  return p && p.classId ? resolveFrame(p.frame) : null;
}

export function resolveAvatar(id, classId, gender) {
  return avatarAllowed(id, classId, gender) ? id : defaultAvatar(classId, gender);
}

// Строка из LEFT JOIN players: av = players.avatar, av_class = class_id, av_gender = data->player->gender.
export function rowAvatar(r) {
  if (!r || !r.av_class) return null;
  return resolveAvatar(r.av, r.av_class, r.av_gender);
}

// Для хранилищ в памяти (тесты): игрок { avatar, classId, gender }.
export function playerAvatar(p) {
  if (!p || !p.classId) return null;
  return resolveAvatar(p.avatar, p.classId, p.gender);
}
