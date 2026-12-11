export type GamePhase =
  | 'WAITING'
  | 'ROLLING'
  | 'MOVING'
  | 'ACTION_PENDING'
  | 'TRADING'
  | 'AUCTION'
  | 'TURN_END'
  | 'GAME_OVER';

export type ColorGroup =
  | 'BROWN'
  | 'LIGHT_BLUE'
  | 'PINK'
  | 'ORANGE'
  | 'RED'
  | 'YELLOW'
  | 'GREEN'
  | 'DARK_BLUE';

export type TileType =
  | 'GO'
  | 'PROPERTY'
  | 'COMMUNITY_CHEST'
  | 'TAX'
  | 'STATION'
  | 'CHANCE'
  | 'JAIL'
  | 'UTILITY'
  | 'FREE_PARKING'
  | 'GO_TO_JAIL';

export interface Tile {
  index: number;
  name: string;
  shortName: string;
  type: TileType;
  colorGroup?: ColorGroup;
  price?: number;
  houseCost?: number;
  /**
   * PROPERTY: [base, 1House, 2Houses, 3Houses, 4Houses, Hotel]
   * STATION: [1Station, 2Stations, 3Stations, 4Stations]
   * UTILITY: [1UtilityMultiplier, 2UtilitiesMultiplier]
   */
  rent?: number[];
  taxAmount?: number;
}

export type CardDeckType = 'CHANCE' | 'COMMUNITY_CHEST';

export type CardEffect =
  | { kind: 'ADD_MONEY'; amount: number }
  | { kind: 'PAY_MONEY'; amount: number }
  | { kind: 'MOVE_TO'; tileIndex: number; collectGo: boolean }
  | { kind: 'MOVE_RELATIVE'; steps: number }
  | { kind: 'MOVE_NEAREST'; targetType: 'STATION' | 'UTILITY'; rentMultiplier: number }
  | { kind: 'GO_TO_JAIL' }
  | { kind: 'GET_OUT_OF_JAIL' }
  | { kind: 'REPAIRS'; perHouse: number; perHotel: number }
  | { kind: 'COLLECT_FROM_ALL'; amount: number }
  | { kind: 'PAY_TO_ALL'; amount: number };

export interface Card {
  id: string;
  deck: CardDeckType;
  title: string;
  description: string;
  effect: CardEffect;
}

export interface PropertyOwnership {
  ownerId: string;
  /** 0-4 houses, 5 = hotel */
  houses: number;
  mortgaged: boolean;
}

export interface Player {
  id: string;
  token: string;
  name: string;
  avatarColor: string;
  avatarIcon: string;
  isAI: boolean;
  isHost: boolean;
  connected: boolean;
  cash: number;
  position: number;
  inJail: boolean;
  jailTurns: number;
  getOutOfJailCards: number;
  bankrupt: boolean;
  doublesCount: number;
  rolledDoublesThisTurn: boolean;
  autoPilot: boolean;
}

export type PublicPlayer = Omit<Player, 'token'>;

export type PendingActionType = 'BUY_OR_AUCTION' | 'DEBT_SETTLEMENT';

export type PostDebtTransition =
  | 'END_TURN'
  | 'GO_TO_JAIL'
  | 'RESUME_JAIL_MOVE';

export interface DebtContext {
  debtorId: string;
  creditorId: string | 'BANK';
  amount: number;
  reason: string;
  postDebtTransition: PostDebtTransition;
  resumeDice?: [number, number];
}

export type AuctionMode = 'OPEN' | 'SEALED';

export interface AuctionState {
  tileIndex: number;
  mode: AuctionMode;
  highestBid: number;
  highestBidderId: string | null;
  passedPlayerIds: string[];
  /** Server-only sealed bids map; sanitized before sending to clients */
  sealedBids: Record<string, number>;
  /** Player IDs who already placed a sealed bid */
  sealedSubmittedIds: string[];
  endsAt: number;
  startedByPlayerId: string;
}

export interface TradeOffer {
  id: string;
  proposerId: string;
  responderId: string;
  offerCash: number;
  offerProperties: number[];
  offerJailCards: number;
  requestCash: number;
  requestProperties: number[];
  requestJailCards: number;
  round: number;
  returnPhase: GamePhase;
  returnPendingAction: PendingActionType | null;
}

export type LogType =
  | 'INFO'
  | 'ROLL'
  | 'BUY'
  | 'RENT'
  | 'CARD'
  | 'JAIL'
  | 'AUCTION'
  | 'TRADE'
  | 'BUILD'
  | 'BANKRUPT'
  | 'WIN';

export interface LogEntry {
  id: string;
  timestamp: number;
  type: LogType;
  message: string;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderColor: string;
  text: string;
  timestamp: number;
}

export interface RoomSettings {
  startingCash: number;
  turnTimeoutSec: number;
  auctionMode: AuctionMode;
  auctionTimeoutSec: number;
  freeParkingJackpot: boolean;
}

export interface MoveAnimation {
  playerId: string;
  from: number;
  to: number;
  steps: number[];
  passedGo: boolean;
  seq: number;
}

export interface RoomState {
  roomCode: string;
  phase: GamePhase;
  pendingAction: PendingActionType | null;
  pendingTileIndex: number | null;
  debt: DebtContext | null;
  auction: AuctionState | null;
  trade: TradeOffer | null;
  players: Player[];
  currentPlayerIndex: number;
  properties: Record<number, PropertyOwnership>;
  chanceDeck: string[];
  communityDeck: string[];
  lastDice: [number, number] | null;
  lastCard: Card | null;
  lastMove: MoveAnimation | null;
  moveSeq: number;
  pendingMoveModifiers?: {
    stationMultiplier?: number;
    overrideUtilityMultiplier?: number;
  } | null;
  turnEndsAt: number | null;
  winnerId: string | null;
  settings: RoomSettings;
  logs: LogEntry[];
  freeParkingPot: number;
  turnNumber: number;
  createdAt: number;
  lastActivityAt: number;
}

export interface PublicRoomState extends Omit<RoomState, 'players' | 'auction'> {
  players: PublicPlayer[];
  auction: Omit<AuctionState, 'sealedBids'> | null;
  youPlayerId?: string;
}

export interface TradeDraft {
  responderId: string;
  offerCash: number;
  offerProperties: number[];
  offerJailCards: number;
  requestCash: number;
  requestProperties: number[];
  requestJailCards: number;
}

export type ClientIntent =
  | { type: 'START_GAME' }
  | { type: 'ROLL_DICE' }
  | { type: 'FINISH_MOVING' }
  | { type: 'BUY_PROPERTY' }
  | { type: 'DECLINE_PROPERTY' }
  | { type: 'PAY_JAIL_BAIL' }
  | { type: 'USE_JAIL_CARD' }
  | { type: 'PLACE_BID'; amount: number }
  | { type: 'PASS_AUCTION' }
  | { type: 'FINALIZE_AUCTION' }
  | { type: 'BUILD_HOUSE'; tileIndex: number }
  | { type: 'SELL_HOUSE'; tileIndex: number }
  | { type: 'MORTGAGE_PROPERTY'; tileIndex: number }
  | { type: 'UNMORTGAGE_PROPERTY'; tileIndex: number }
  | { type: 'PROPOSE_TRADE'; draft: TradeDraft }
  | { type: 'ACCEPT_TRADE' }
  | { type: 'REJECT_TRADE' }
  | { type: 'COUNTER_TRADE'; draft: TradeDraft }
  | { type: 'SETTLE_DEBT' }
  | { type: 'DECLARE_BANKRUPTCY' }
  | { type: 'END_TURN' }
  | { type: 'PLAY_AGAIN' };

export interface ActionError {
  ok: false;
  error: string;
}

export interface ActionSuccess {
  ok: true;
  state: RoomState;
}

export type EngineResult = ActionSuccess | ActionError;
