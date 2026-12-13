import type { ClientIntent, PublicPlayer, PublicRoomState } from '@rento/shared';
import type { CompiledMap, CompiledTile } from '@rento/shared/map';
import { formatMoney, inkOn } from '../lib/theme';
import {
  currentRent,
  districtColor,
  districtHasHouses,
  districtHasMortgage,
  districtName,
  hasDistrictMonopoly,
  mortgageValue,
  redeemCost,
  type ManagePerms,
} from '../lib/rules';
import { Btn, Modal, PlayerToken, TileIcon } from './ui';
import { TILE_TYPE_LABELS } from '../lib/tileStyle';
import { levelLabel, roomHouseRules } from '../lib/houseRules';

const TYPE_LABEL = TILE_TYPE_LABELS;

const TYPE_HELP: Partial<Record<CompiledTile['type'], string>> = {
  chance: '停在这里抽一张机会卡。',
  fate: '停在这里抽一张命运卡。',
  jail: '路过只是探监。被关进来要掷出豹子、交保释金或用出狱卡。',
  go_to_jail: '停在这里直接入狱，不经过起点。',
  rest: '安全格，什么都不会发生。',
};

export function TileInspector({
  state,
  map,
  tile,
  me,
  perms,
  onIntent,
  onClose,
}: {
  state: PublicRoomState;
  map: CompiledMap;
  tile: CompiledTile;
  me: PublicPlayer | undefined;
  perms: ManagePerms;
  onIntent: (intent: ClientIntent) => void;
  onClose: () => void;
}) {
  const own = state.properties[tile.index];
  const owner = own ? state.players.find((p) => p.id === own.ownerId) : undefined;
  const color = districtColor(map, tile);
  const isMine = Boolean(own && me && own.ownerId === me.id);
  const here = state.players.filter((p) => !p.bankrupt && p.position === tile.index);
  const diceTotal = state.lastDice ? state.lastDice[0] + state.lastDice[1] : 7;
  const rentNow = currentRent(state, map, tile.index, diceTotal);

  const mono = tile.district && me ? hasDistrictMonopoly(state, map, tile.district, me.id) : false;
  const groupMortgaged = tile.district ? districtHasMortgage(state, map, tile.district) : false;
  const groupHouses = tile.district ? districtHasHouses(state, map, tile.district) : false;
  const houses = own?.houses ?? 0;
  const canBuild =
    perms.setBuild && isMine && tile.type === 'property' && mono && !groupMortgaged && !own?.mortgaged && houses < 5 && (me?.cash ?? 0) >= (tile.houseCost ?? Infinity);
  const canSell = perms.liquidate && isMine && houses > 0;
  const canMortgage = perms.liquidate && isMine && !own?.mortgaged && (tile.type !== 'property' || !groupHouses);
  const canRedeem = perms.build && isMine && Boolean(own?.mortgaged) && (me?.cash ?? 0) >= redeemCost(tile);

  const send = (intent: ClientIntent) => onIntent(intent);
  const hr = roomHouseRules(state, map);
  const buildHint =
    hr.buildMode === 'set'
      ? mono
        ? null
        : '集齐整个街区才能盖房。'
      : hr.buildMode === 'revisit'
      ? `村规：停在这块地上可以加盖一级，最多到 ${levelLabel(hr.revisitMaxLevel)}。`
      : mono
      ? null
      : `还没集齐街区；村规允许停在这块地上加盖一级，最多到 ${levelLabel(hr.revisitMaxLevel)}。`;

  return (
    <Modal
      onClose={onClose}
      kicker={tile.district ? `${districtName(map, tile.district)} · ${TYPE_LABEL[tile.type]}` : TYPE_LABEL[tile.type]}
      title={tile.name}
      width="max-w-md"
    >
      {color && (
        <div className="-mx-5 -mt-4 mb-4 h-5 border-b-3 border-ink" style={{ background: color }} aria-hidden="true" />
      )}
      <div className="flex flex-col gap-4">
        {!color && (
          <div className="flex items-center gap-3">
            <span className="grid h-12 w-12 place-items-center border-3 border-ink bg-white shadow-hard-xs">
              <TileIcon type={tile.type} size={26} tags={tile.tags} />
            </span>
            {TYPE_HELP[tile.type] && <p className="text-sm font-bold">{TYPE_HELP[tile.type]}</p>}
          </div>
        )}

        {tile.description && <p className="-mt-1 text-sm font-bold italic">{tile.description}</p>}
        {tile.price !== null && (
          <div className="grid grid-cols-3 gap-2">
            <Stat label="地价" value={formatMoney(tile.price)} />
            {tile.houseCost !== null && <Stat label="每栋" value={formatMoney(tile.houseCost)} />}
            <Stat label="抵押" value={formatMoney(mortgageValue(tile))} />
          </div>
        )}
        {tile.passToll !== null && (
          <div className="flex items-stretch border-3 border-ink bg-white">
            <span className="hazard w-4 shrink-0 border-r-3 border-ink" aria-hidden="true" />
            <p className="px-3 py-2 text-sm font-bold">
              咽喉要道：有主之后，别人从这里经过（不停下）要付地主{' '}
              <span className="font-mono">{formatMoney(tile.passToll)}</span>，集齐全区翻倍为{' '}
              <span className="font-mono">{formatMoney(tile.passToll * 2)}</span>；停在这里照常收租。已抵押时不收。
            </p>
          </div>
        )}
        {tile.type === 'tax' && <Stat label="税额" value={formatMoney(tile.amount ?? 0)} />}
        {tile.type === 'toll' && (
          <p className="text-sm font-bold">
            每次经过或停下都要交 <span className="font-mono">{formatMoney(tile.fee ?? 0)}</span>。
          </p>
        )}
        {tile.type === 'start' && (
          <p className="text-sm font-bold">
            经过或停下领取 <span className="font-mono">{formatMoney(map.rules.passStartBonus)}</span>
            {hr.doubleStartOnLanding && (
              <>
                ；正好停在这里领双倍 <span className="font-mono">{formatMoney(map.rules.passStartBonus * 2)}</span>
              </>
            )}
            。
          </p>
        )}

        {tile.rent && tile.type === 'property' && (
          <table className="w-full border-3 border-ink bg-white text-sm">
            <tbody>
              {['空地', '1 栋', '2 栋', '3 栋', '4 栋', '酒店'].map((label, i) => (
                <tr
                  key={label}
                  className={`border-b-2 border-ink/15 last:border-0 ${houses === i && own ? 'bg-brand-yellow' : ''}`}
                >
                  <td className="px-3 py-1.5 font-bold">{label}{i === 0 ? '（垄断翻倍）' : ''}</td>
                  <td className="px-3 py-1.5 text-right font-mono font-bold">{formatMoney(tile.rent?.[i] ?? 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tile.rent && tile.type === 'transit' && (
          <p className="text-sm font-bold">
            按拥有的交通站数收租：{tile.rent.map((r) => formatMoney(r)).join(' / ')}。
          </p>
        )}
        {tile.rent && tile.type === 'utility' && (
          <p className="text-sm font-bold">租金 = 骰子点数 × {tile.rent.join(' / ')}（按拥有的公用事业数）。</p>
        )}

        {(tile.price !== null || owner) && (
          <div className="flex items-center justify-between gap-3 border-3 border-ink bg-white px-3 py-2.5">
            {owner ? (
              <div className="flex items-center gap-2.5">
                <PlayerToken player={owner} size={30} />
                <div>
                  <div className="text-xs font-bold">地主</div>
                  <div className="font-black">
                    {owner.name}
                    {own?.mortgaged ? '（已抵押）' : owner.inJail ? (hr.rentInJail ? '（坐牢中，照收租）' : '（坐牢中，不收租）') : ''}
                  </div>
                </div>
              </div>
            ) : (
              <div className="font-black">无主地</div>
            )}
            {rentNow !== null && owner && (
              <div className="text-right">
                <div className="text-xs font-bold">当前租金</div>
                <div className="font-mono text-lg font-bold">{formatMoney(rentNow)}</div>
              </div>
            )}
          </div>
        )}

        {here.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-sm font-bold">
            在这里：
            {here.map((p) => (
              <span key={p.id} className="inline-flex items-center gap-1.5">
                <PlayerToken player={p} size={22} />
                {p.name}
              </span>
            ))}
          </div>
        )}

        {isMine && (
          <div className="flex flex-col gap-2">
            {!perms.liquidate && <p className="text-xs font-bold">轮到你掷骰前或回合结束前才能盖房、抵押。</p>}
            <div className="grid grid-cols-2 gap-2">
              {tile.type === 'property' && hr.buildMode !== 'revisit' && (
                <Btn tone="lime" disabled={!canBuild} onClick={() => send({ type: 'BUILD_HOUSE', tileIndex: tile.index })}>
                  {houses === 4 ? '升级酒店' : '盖房'} {formatMoney(tile.houseCost ?? 0)}
                </Btn>
              )}
              {tile.type === 'property' && (
                <Btn disabled={!canSell} onClick={() => send({ type: 'SELL_HOUSE', tileIndex: tile.index })}>
                  卖房 +{formatMoney(Math.floor((tile.houseCost ?? 0) / 2))}
                </Btn>
              )}
              {own?.mortgaged ? (
                <Btn tone="yellow" disabled={!canRedeem} onClick={() => send({ type: 'UNMORTGAGE_PROPERTY', tileIndex: tile.index })}>
                  赎回 {formatMoney(redeemCost(tile))}
                </Btn>
              ) : (
                <Btn disabled={!canMortgage} onClick={() => send({ type: 'MORTGAGE_PROPERTY', tileIndex: tile.index })}>
                  抵押 +{formatMoney(mortgageValue(tile))}
                </Btn>
              )}
            </div>
            {tile.type === 'property' && buildHint && <p className="text-xs font-bold">{buildHint}</p>}
          </div>
        )}
      </div>
    </Modal>
  );
}

function Stat({ label, value, swatch }: { label: string; value: string; swatch?: string }) {
  return (
    <div className="border-3 border-ink bg-white px-2.5 py-1.5" style={swatch ? { background: swatch, color: inkOn(swatch) } : undefined}>
      <div className="text-[11px] font-bold">{label}</div>
      <div className="font-mono text-base font-bold">{value}</div>
    </div>
  );
}
