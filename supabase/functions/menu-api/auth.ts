/**
 * menu-api のトークン認証（docs/specs/features/agent-menu.md §3.2 / §4.2）。
 * `Authorization: Bearer hkp_<token>` の sha256(hex) を `agent_api_resolve_token` で引く。
 * 平文トークンは DB に送らない。
 */

export const TOKEN_PREFIX = "hkp_";
// hkp_ + base64url(32 bytes) = 47 文字。余裕を持たせつつ極端に長い入力は弾く。
const MAX_TOKEN_LENGTH = 200;
const TOKEN_RE = /^hkp_[A-Za-z0-9_-]+$/;

export interface AgentContext {
  tokenId: string;
  userId: string;
  householdId: string;
  /** トークン名（登録元エージェント名の既定値） */
  name: string;
}

/** Authorization ヘッダーから hkp_ トークンを取り出す。形式が違えば null。 */
export const extractBearerToken = (header: string | null): string | null => {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  const token = match?.[1];
  if (!token || token.length > MAX_TOKEN_LENGTH || !TOKEN_RE.test(token)) return null;
  return token;
};

export const sha256Hex = async (value: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
};

export type TokenResolver = (tokenHash: string) => Promise<AgentContext | null>;

/** トークンを検証して呼び出し元のコンテキストを返す。無効・失効なら null。 */
export const authenticate = async (
  header: string | null,
  resolve: TokenResolver,
): Promise<AgentContext | null> => {
  const token = extractBearerToken(header);
  if (!token) return null;
  return resolve(await sha256Hex(token));
};
