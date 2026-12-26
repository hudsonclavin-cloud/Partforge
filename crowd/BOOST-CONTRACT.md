# Boost contract, version 1

How a science puzzle pays out a timed boost inside another game. The same contract is used by Featherweight
(this repo's `crowd/`) and Lattice (`umgen crowd`), so a partner game connects once and can use either.

Three parties:

- **Player**, known only by a random id the partner game makes up. No name, email, age or address is ever sent.
- **Puzzle server**, which hands out puzzles, recomputes every answer itself, and signs boosts.
- **Partner game server**, which redeems a signed boost once and switches the boost on.

## Endpoints (JSON over HTTPS)

| Call | Who | Body or query | Answer |
| --- | --- | --- | --- |
| `GET /v1/puzzle?player=ID` | player | | `{attempt, puzzle}` |
| `POST /v1/submit` | player | `{attempt, player, solution, ms}` | `{verdict, boost, not_paid}` |
| `POST /v1/boost/redeem` | partner server | `{token}` with `Authorization: Bearer <partner key>` | `{valid, minutes, player, reason}` |
| `GET /v1/health` | anyone | | `{ok, game, rules, puzzles, check}` |

`solution` is hex cells for Featherweight and a string of 0 and 1, one per choice site, for Lattice.

`verdict` is `{valid, reasons[], score, unit, lower_is_better, bot, best, beat_bot, record, basis}`. `basis` names
what produced the score (`fem-r2`, `mattersim-static`, or `pair-model` in development only). The page's own score
is never sent and never used.

`boost` is null or `{token, minutes, expires_at, kind}` with `kind` `beat_bot` or `record`. `expires_at` is in seconds
since 1970. When `boost` is null, `not_paid` says why in a few words, so the player is not left guessing; otherwise it
is null.

If the reply gets lost, send the same answer for the same attempt again within 24 hours: the server returns the same
verdict and the same boost. The token still works only once. An answer that could not be read at all is not kept, so
sending it again gives an error.

If the partner server loses the reply to a redemption, it asks again. `already redeemed` for a token it has just sent
itself, and only it can, means that the first try went through: it takes `minutes` and `player` from the token's
payload. So it should write down the `jti` before it redeems.

## The token

`base64url(payload JSON) + "." + base64url(HMAC-SHA256(secret, base64url(payload JSON)))`, no padding. Payload:

```json
{"v":1,"jti":"random 128 bits hex","game":"feather","puzzle":"wall-hook","player":"ID","minutes":30,"kind":"beat_bot","iat":1766700000,"exp":1766786400}
```

`iat` and `exp` are seconds since 1970; a token lives 24 hours and is redeemed once (`jti`). The secret comes from
the environment variable `BOOST_SECRET` (32 characters or more) and the partner key from `BOOST_PARTNER_KEY`. A
server without them refuses to start unless it is told `--dev`, and then it says so on every start and in `/v1/health`.
Signatures and keys are compared in constant time.

## When a boost is paid

1. The answer is legal and passes when the server recomputes it.
2. It beats the bot by more than rounding. The bot is the game's own polish button, pressed until it changes nothing.
   A flat reward for playing is deliberately absent: it pays for clicking through.
3. The player has not already been paid for this puzzle, and has had fewer than 4 boosts today (UTC).
4. The same answer has not already been paid 20 times. After that it is on a forum somewhere. A server may also refuse
   to pay for a copy, or a near copy, of an answer it has published itself, where an honest player is unlikely to
   land on it.
5. It was not faster than a person can be: under 3 seconds from handing out the puzzle is recorded and not paid.

A new record (better than anything a computer or a person has found) pays 60 minutes instead of 30.

Every attempt is kept, paid or not, as one line of JSON: attempt id, puzzle id and rules version, player id, time,
solution, verdict, whether it was paid and why not. That log is what the pilot analysis reads. Losing attempts are
data too.

## Limits

60 requests a minute per address (redemptions with the right partner key are not counted), bodies up to 16 KB, unknown
fields ignored. An `attempt` takes one answer, only from the player it was given to, within 24 hours. Errors are
`{"error": "..."}` with a 4xx or 5xx status. After a 500 or 503 the same attempt can be sent again.

## What a partner must do

- Ask before the first puzzle: say that answers are used for research and published without any identity.
- For players under 16, follow the consent law where they live, or leave them out. This contract sends no personal
  data, but the partner's own account link may be personal data.
- Never sell boosts of this kind for money next to the puzzle. Paying to skip turns the puzzle into an obstacle.
