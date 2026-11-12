# Network pitfalls

Catalog of known client-server traffic mistakes in DayZ mods — what an RPC costs, and how that cost fails in game. Every entry follows from engine behaviour read out of the DayZ 1.29 binaries, not from guesswork. Format: symptom → cause → safe pattern → bad/good examples.

Trusting what a client sends, throttling what it can trigger and bounding what one command costs are entries 13, 15 and 17 of `reference/engine-pitfalls.md` in `dayz-scripting`.

---

## 1. A repeating message larger than one datagram

**Symptom:** under packet loss a stream stutters — a HUD value freezes then jumps, a scoreboard lags — and every other RPC to the same player lags with it. The fuller the message, the worse it gets.

**Cause:** at the default server settings one datagram carries up to 1348 bytes of message data, the RPC's own type and target included. A guaranteed RPC past that is cut into parts, and `OnRPC` sees it only once the last part has landed. Guaranteed RPCs to one player also arrive in the order they were sent, so a lost part holds every guaranteed RPC queued behind it until the resend. At 1% loss a five-part message is late about 5% of the time — on every send, when the message is a stream.

**Safe pattern:** size every repeating message at its codec's ceilings — the counts its reader accepts, not a typical load — and hold it under 1300 bytes. Write the worst case in a comment beside the codec. A one-off, such as a handshake or a collection sent on join, may run longer when its reader can wait for it.

`ScriptRPC` writes raw values, with no type tags and no padding:

| Written | Bytes |
|---|---|
| `int`, `bool`, enum value | 4 |
| `float` | 4 |
| `vector` | 12 |
| `string` | 4 + its length in bytes |
| `array<T>` | 4 + each element |
| an entity (`Object` and below) | a network reference, never its fields |
| any other class instance | every field, recursively |

Small RPCs cost less than their count suggests: guaranteed RPCs queued for one player in the same frame leave packed together, up to 1300 bytes.

```c
// good — the worst case sits where the next field would be added
// Worst case, a full 100-slot server: 4 + 100 * (4 + 4 + 4) = 1204 bytes
static bool WriteScores(ParamsWriteContext ctx, notnull array<int> numbers, notnull array<int> kills, notnull array<int> deaths)
```

---

## 2. `guaranteed = false` on a message over one datagram

**Symptom:** the RPC behaves as guaranteed — resent until acknowledged, stale ticks retransmitted, and in line behind every other guaranteed RPC to that player.

**Cause:** past 1348 bytes the engine sends a non-guaranteed message as guaranteed on its own, so the flag the code passes stops meaning anything.

**Safe pattern:** a non-guaranteed RPC fits one datagram at its ceiling. Past that, send it guaranteed on purpose and size it by entry 1.

---

## 3. An identity string on a repeating message

**Symptom:** entry 1, reached at a modest count — twenty rows of an identity and a few counters already fill a datagram.

**Cause:** every record names its subject by a string — a hashed id, a name, a class name — that the reader was already told. `PlayerIdentity.GetId()` is 44 characters, so it rides as 48 bytes.

**Safe pattern:** give the subject an int once, in the packet that says who it is, and repeat only the int. Send that packet guaranteed and before the first one that uses the number: guaranteed RPCs to a player keep their order, so the mapping lands first. Hand numbers out from a server counter that never reuses one, so a stale mapping can never name the wrong player, and let a reader that meets a number it does not know skip the record.

```c
// bad — 48 bytes of identity per row, every update
ctx.Write(identity.GetId());
ctx.Write(kills);

// good — the number went out once, beside the identity, when the player joined the board
ctx.Write(NumberOf(identity.GetId()));
ctx.Write(kills);
```

---

## 4. A one-shot event on a non-guaranteed send

**Symptom:** an event now and then never shows — a line in a kill feed, a hit marker, a state change — and no log says why.

**Cause:** the event rides a non-guaranteed tick that is not repeated. A lost datagram takes it for good, and so does a busy channel: non-guaranteed RPCs leave only after all guaranteed traffic to that player, and one still queued 800 ms after `Send` is thrown away.

**Safe pattern:** send non-guaranteed only for a stream whose next tick supersedes the last in full. An event goes guaranteed, on its own RPC or on every tick until the reader has it.

```c
// bad — the kill rides one non-guaranteed status tick
tick.Write(killed);
tick.Send(null, MY_RPC_STATUS, false, identity);

// good — the event goes guaranteed, on its own
ScriptRPC kill = new ScriptRPC();
kill.Write(victimNumber);
kill.Send(null, MY_RPC_KILL, true, identity);
```

---

## 5. Bit-packed fields without masks

**Symptom:** one field reads wrong only at its extremes — past 255 km/h a vehicle's speed spills into its fuel, a reverse gear of -1 fills every field at once.

**Cause:** several small fields share one int, and a value past its width carries into its neighbour.

**Safe pattern:** mask each field on write and clamp each on read.

```c
// bad — speed 256 carries into fuel, gear -1 sets every bit
int packed = gear | (speed << 3) | (fuel << 11);

// good
int packed = (gear & 7) | ((speed & 255) << 3) | ((fuel & 127) << 11);
```

---

## 6. A broadcast where a reader is meant

**Symptom:** traffic and client-side handling grow with the server's population rather than with the players the data concerns.

**Cause:** a null recipient in `ScriptRPC.Send` or `RPCSingleParam` means every connected player, and the server sends each of them a copy of their own.

**Safe pattern:** send to each `PlayerIdentity` the data concerns.

```c
// bad — every connected player gets the territory's member list
rpc.Send(null, MY_RPC_TERRITORY, true, null);

// good — only its members
foreach (PlayerIdentity member: members) {
    rpc.Send(null, MY_RPC_TERRITORY, true, member);
}
```

---

## 7. A command answered with a whole collection

**Symptom:** a player buying one item from a trader with a thousand listings spikes outbound traffic, and a looping client multiplies it.

**Cause:** the server answers each command by re-sending the whole collection — a request of a few bytes buys a response of many datagrams.

**Safe pattern:** answer with what changed. Where the whole collection stays the answer, bound its ceiling so the worst case is written down and affordable, and throttle the command by entry 15 of `engine-pitfalls.md`.

---

## 8. Entity state sent by RPC

**Symptom:** a client that streams an entity in after the change — joined later, walked into range — shows it in its default state.

**Cause:** state that belongs to the entity went out once as an RPC, and nothing re-sends it to a client that meets the entity afterwards.

**Safe pattern:** register the variable for network sync in the constructor and mark the entity dirty after each change; the engine delivers it to every client that holds the entity. For Int and Float, a `min` different from `max` quantizes to that range. RPC stays for events and for data addressed to one reader.

```c
// good
class MyLamp: ItemBase
{
    protected bool m_Lit;

    void MyLamp()
    {
        RegisterNetSyncVariableBool("m_Lit");
    }

    void SetLit(bool lit)
    {
        m_Lit = lit;
        SetSynchDirty();
    }
}
```

---

## 9. An RPC sent before the other side is ready

**Symptom:** a packet the server pushes to a player who is still connecting never arrives, and the server's log says nothing. On the client, an RPC sent too early is lost with `Attempted to send RPC id %d too early, player is not logged in yet.` in the RPT.

**Cause:** the server's `ScriptRPC.Send` skips every player who has not yet reached the `PLAYER ASSIGNED` connection state, without a word. The client refuses to send before it is `LOGGED IN`.

**Safe pattern:** let the client ask. The client sends a hello once its mission is running, the server's first packets answer it, and anything the server pushes on its own goes only to players it has already heard from.
