// Герой удалён: убираем его из Пантеона, друзей, почты и арены.
// Если он вёл Пантеон, главой становится старейшина, а без старейшин — самый давний участник.
export async function forgetHero(sql, playerId) {
  const m = await sql`SELECT pantheon_id, role FROM pantheon_members WHERE player_id = ${playerId}`;
  if (m.length) {
    const pid = m[0].pantheon_id;
    await sql`DELETE FROM pantheon_members WHERE player_id = ${playerId}`;
    if (m[0].role === "leader") {
      const heir = await sql`
        SELECT player_id FROM pantheon_members WHERE pantheon_id = ${pid}
        ORDER BY (role = 'elder') DESC, joined_at ASC LIMIT 1`;
      if (heir.length) {
        await sql`UPDATE pantheon_members SET role = 'leader' WHERE player_id = ${heir[0].player_id}`;
        await sql`UPDATE pantheons SET leader_id = ${heir[0].player_id} WHERE id = ${pid}`;
      } else {
        await sql`DELETE FROM pantheons WHERE id = ${pid}`;
      }
    }
  }
  await sql`DELETE FROM pantheon_requests WHERE player_id = ${playerId}`;
  await sql`DELETE FROM friends WHERE a = ${playerId} OR b = ${playerId}`;
  await sql`DELETE FROM mail WHERE to_id = ${playerId}`;
  await sql`DELETE FROM arena_fighters WHERE player_id = ${playerId}`;
  await sql`DELETE FROM ether_ledger WHERE player_id = ${playerId}`;
  await sql`DELETE FROM ether_wallet WHERE player_id = ${playerId}`;
  await sql`DELETE FROM pass_owners WHERE player_id = ${playerId}`;
  await sql`DELETE FROM player_online WHERE player_id = ${playerId}`;
}
