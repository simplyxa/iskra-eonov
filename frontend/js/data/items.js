const ITEMS = {
  minor_divine_shard: {
    id: "minor_divine_shard",
    name: "Малый Божественный Осколок",
    description: "Слабо светящийся осколок чистой божественной энергии. Можно использовать для восстановления сил.",
    type: "consumable",
    effect: {
      heal: 40,
      energy: 25
    },
    stackable: true
  },

  minor_shard: {
    id: "minor_shard",
    name: "Осколок Энергии",
    description: "Небольшой кристалл, содержащий немного силы.",
    type: "consumable",
    effect: {
      energy: 30
    },
    stackable: true
  },

  health_potion: {
    id: "health_potion",
    name: "Зелье Жизни",
    description: "Простое зелье, восстанавливающее здоровье.",
    type: "consumable",
    effect: {
      heal: 50
    },
    stackable: true
  }
};
