import type { MapCard, MapTileType } from './types.js';

/**
 * Starter chance and fate decks for new maps (the editor uses them).
 *
 * Called with only the start tile id, the decks use effects that work on every map
 * that has a start tile: money, steps, back to start, repairs and payments between players.
 * Pass the tile types the map contains to also get cards that need a jail, stations or
 * utilities, and to get an empty deck for a card type the map has no tiles for
 * (so the validator does not warn about an unused deck).
 */
export function defaultDecks(
  startTileId: string,
  presentTypes?: Iterable<MapTileType>
): { chance: MapCard[]; fate: MapCard[] } {
  const present = presentTypes ? new Set(presentTypes) : null;
  const has = (t: MapTileType) => present?.has(t) ?? false;

  const chance: MapCard[] = [
    { id: 'c-flea-market', title: '跳蚤市场', text: '你在街角摆摊卖旧物，进账 $100。', effect: { kind: 'gain', amount: 100 } },
    { id: 'c-bonus', title: '年终奖', text: '老板发了年终奖，领取 $150。', effect: { kind: 'gain', amount: 150 } },
    { id: 'c-lucky-coin', title: '捡到硬币', text: '路边捡到一枚老硬币，卖了 $50。', effect: { kind: 'gain', amount: 50 } },
    { id: 'c-bike', title: '顺风单车', text: '扫到一辆共享单车，前进 3 格。', effect: { kind: 'move_steps', steps: 3 } },
    { id: 'c-shortcut', title: '抄近路', text: '熟人带你穿小巷，前进 5 格。', effect: { kind: 'move_steps', steps: 5 } },
    { id: 'c-forgot-keys', title: '忘带钥匙', text: '走到一半发现忘带钥匙，沿来路后退 2 格。', effect: { kind: 'move_steps', steps: -2 } },
    {
      id: 'c-dinner-call',
      title: '回家吃饭',
      text: '家里喊你回去吃饭，前往起点并领取奖励。',
      effect: { kind: 'move_to', tile: startTileId, collectStartBonus: true },
    },
    { id: 'c-birthday', title: '生日聚会', text: '今天你过生日，每位玩家送你 $30。', effect: { kind: 'collect_from_each', amount: 30 } },
    { id: 'c-parking-ticket', title: '违停罚单', text: '车停错了位置，罚款 $50。', effect: { kind: 'pay', amount: 50 } },
    {
      id: 'c-renovation',
      title: '社区翻新',
      text: '街道统一翻新外墙：每栋房子付 $25，每座酒店付 $100。',
      effect: { kind: 'repairs', perHouse: 25, perHotel: 100 },
    },
  ];

  const fate: MapCard[] = [
    { id: 'f-dentist', title: '看牙医', text: '牙疼了一整晚，挂号加治疗共 $100。', effect: { kind: 'pay', amount: 100 } },
    { id: 'f-raffle', title: '社区抽奖', text: '居委会抽奖抽中头奖，领取 $200。', effect: { kind: 'gain', amount: 200 } },
    { id: 'f-treat', title: '请客吃饭', text: '升职了要请客，付给每位玩家 $25。', effect: { kind: 'pay_each', amount: 25 } },
    {
      id: 'f-upkeep',
      title: '房屋保养',
      text: '雨季漏水要修：每栋房子付 $40，每座酒店付 $115。',
      effect: { kind: 'repairs', perHouse: 40, perHotel: 115 },
    },
    { id: 'f-wrong-way', title: '走错路', text: '看错了路牌，沿来路后退 3 格。', effect: { kind: 'move_steps', steps: -3 } },
    { id: 'f-old-books', title: '旧书换钱', text: '把一箱旧书卖给收购站，得 $25。', effect: { kind: 'gain', amount: 25 } },
    { id: 'f-car-repair', title: '车子抛锚', text: '半路车子抛锚，修理费 $150。', effect: { kind: 'pay', amount: 150 } },
    { id: 'f-crowdfund', title: '小额众筹', text: '你的小店众筹成功，每位玩家支持你 $10。', effect: { kind: 'collect_from_each', amount: 10 } },
    {
      id: 'f-meeting',
      title: '临时开会',
      text: '公司临时开会，前往起点并领取奖励。',
      effect: { kind: 'move_to', tile: startTileId, collectStartBonus: true },
    },
    { id: 'f-repaid', title: '邻居还钱', text: '邻居还了去年借的钱，收回 $75。', effect: { kind: 'gain', amount: 75 } },
  ];

  if (has('transit')) {
    chance.push({
      id: 'c-catch-bus',
      title: '赶早班车',
      text: '前往最近的车站，按正常车费结算。',
      effect: { kind: 'move_nearest', tileType: 'transit' },
    });
  }
  if (has('utility')) {
    fate.push({
      id: 'f-meter-check',
      title: '上门抄表',
      text: '前往最近的公用事业；若已有主人，按骰子点数的 8 倍付费。',
      effect: { kind: 'move_nearest', tileType: 'utility', rentMultiplier: 8 },
    });
  }
  if (has('jail')) {
    chance.push({ id: 'c-good-lawyer', title: '律师朋友', text: '留着这张卡，入狱时可以免费出狱。', effect: { kind: 'jail_free' } });
    fate.push({ id: 'f-caught', title: '违章被查', text: '闯红灯被当场抓到，直接入狱。', effect: { kind: 'go_to_jail' } });
    fate.push({ id: 'f-bail-card', title: '担保人', text: '有人愿意为你担保，留着这张卡，入狱时可以免费出狱。', effect: { kind: 'jail_free' } });
  }

  return {
    chance: present && !present.has('chance') ? [] : chance,
    fate: present && !present.has('fate') ? [] : fate,
  };
}
