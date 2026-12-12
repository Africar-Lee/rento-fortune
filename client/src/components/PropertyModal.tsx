import type { ClientIntent, PublicRoomState } from '@rento/shared';
import type { CompiledMap } from '@rento/shared/map';
import { districtTint, formatMoney } from '../lib/theme';
import {
  districtColor,
  districtHasHouses,
  districtHasMortgage,
  hasDistrictMonopoly,
  managePerms,
  mortgageValue,
  ownedTileIndices,
  redeemCost,
} from '../lib/rules';
import { buildRuleText, roomHouseRules } from '../lib/houseRules';
import { Btn, Modal } from './ui';

export function PropertyModal({
  state,
  map,
  isOpen,
  onClose,
  onIntent,
}: {
  state: PublicRoomState;
  map: CompiledMap;
  isOpen: boolean;
  onClose: () => void;
  onIntent: (intent: ClientIntent) => void;
}) {
  if (!isOpen) return null;
  const me = state.players.find((p) => p.id === state.youPlayerId);
  if (!me) return null;
  const perms = managePerms(state, me.id, map);
  const hr = roomHouseRules(state, map);
  const mine = ownedTileIndices(state, me.id);

  // Group by district, in map order; transit and utilities at the end.
  const groups = new Map<string, number[]>();
  for (const idx of mine) {
    const t = map.tiles[idx];
    const key = t?.district ?? `~${t?.type ?? 'other'}`;
    groups.set(key, [...(groups.get(key) ?? []), idx]);
  }
  const order = [...map.districts.map((d) => d.id), '~transit', '~utility'];
  const keys = [...groups.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b));

  return (
    <Modal kicker={`现金 ${formatMoney(me.cash)}`} title="我的地产" width="max-w-2xl" onClose={onClose}>
      {!perms.liquidate && <p className="mb-3 text-sm font-black">轮到你掷骰前或回合结束前才能盖房、抵押。</p>}
      {hr.buildMode !== 'set' && (
        <p className="mb-3 border-3 border-ink bg-brand-yellow px-3 py-1.5 text-sm font-black">村规 · {buildRuleText(hr)}。</p>
      )}
      {mine.length === 0 && <div className="py-8 text-center text-lg font-black">还没有地产。</div>}
      <div className="flex flex-col gap-4">
        {keys.map((key) => {
          const district = map.districts.find((d) => d.id === key);
          const idxs = groups.get(key) ?? [];
          const mono = district ? hasDistrictMonopoly(state, map, district.id, me.id) : false;
          const groupMortgaged = district ? districtHasMortgage(state, map, district.id) : false;
          const groupHouses = district ? districtHasHouses(state, map, district.id) : false;
          return (
            <section key={key}>
              <div className="mb-1.5 flex items-center gap-2 font-black">
                <span className="h-4 w-4 border-2 border-ink" style={{ background: district ? districtTint(district.color) : '#fff' }} aria-hidden="true" />
                {district?.name ?? (key === '~transit' ? '交通' : '公用事业')}
                {district && (
                  <span className={`px-1 text-[11px] ${mono ? 'bg-brand-lime' : 'bg-white'} border-2 border-ink`}>
                    {mono ? '已垄断' : `${idxs.length}/${district.tileIds.length}`}
                  </span>
                )}
              </div>
              <div className="flex flex-col gap-2">
                {idxs.map((idx) => {
                  const t = map.tiles[idx];
                  const own = state.properties[idx];
                  if (!t || !own) return null;
                  const canBuild =
                    perms.setBuild && t.type === 'property' && mono && !groupMortgaged && !own.mortgaged && own.houses < 5 && me.cash >= (t.houseCost ?? Infinity);
                  return (
                    <div
                      key={idx}
                      className={`flex flex-wrap items-center gap-3 border-3 border-ink px-3 py-2 ${own.mortgaged ? 'mortgaged-stripes' : 'bg-white'}`}
                    >
                      <span className="h-8 w-2.5 shrink-0 border-2 border-ink" style={{ background: districtColor(map, t) ?? '#fff' }} aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-black">{t.name}</div>
                        <div className="text-xs font-bold">
                          {own.mortgaged ? '已抵押' : own.houses === 5 ? '酒店' : own.houses > 0 ? `${own.houses} 栋房` : '空地'}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {t.type === 'property' && (
                          <>
                            {hr.buildMode !== 'revisit' && (
                              <Btn size="sm" tone="lime" disabled={!canBuild} onClick={() => onIntent({ type: 'BUILD_HOUSE', tileIndex: idx })}>
                                盖 {formatMoney(t.houseCost ?? 0)}
                              </Btn>
                            )}
                            <Btn size="sm" disabled={!perms.liquidate || own.houses <= 0} onClick={() => onIntent({ type: 'SELL_HOUSE', tileIndex: idx })}>
                              卖房
                            </Btn>
                          </>
                        )}
                        {own.mortgaged ? (
                          <Btn
                            size="sm"
                            tone="yellow"
                            disabled={!perms.build || me.cash < redeemCost(t)}
                            onClick={() => onIntent({ type: 'UNMORTGAGE_PROPERTY', tileIndex: idx })}
                          >
                            赎回 {formatMoney(redeemCost(t))}
                          </Btn>
                        ) : (
                          <Btn
                            size="sm"
                            disabled={!perms.liquidate || (t.type === 'property' && groupHouses)}
                            onClick={() => onIntent({ type: 'MORTGAGE_PROPERTY', tileIndex: idx })}
                          >
                            抵押 +{formatMoney(mortgageValue(t))}
                          </Btn>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </Modal>
  );
}
