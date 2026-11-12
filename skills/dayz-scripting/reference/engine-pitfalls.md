# Pitfalls and segfaults

Catalog of known issues in the Enfusion engine and Enforce Script language. Every entry is a reproducible problem, not a theoretical one. Format: symptom → cause → safe pattern → bad/good examples.

`SKILL.md` carries the invariants; this is the full catalog behind them.

---

## 1. Empty `#ifdef` / `#ifndef` blocks

**Symptom:** segfault during compilation or load, with no clear error message.

**Cause:** the Enforce Script preprocessor crashes on empty conditional blocks, even when the body contains only comments.

**Safe pattern:** either remove the block, or place at least one real statement inside it.

```c
// bad — crash
#ifdef FOO
    // TODO: add logic
#endif

// bad — crash, a comment doesn't count as a statement
#ifdef FOO
#endif

// good — has a real statement
#ifdef FOO
    int dummy;
#endif

// good — block removed
```

---

## 2. Complex expressions in array assignment

**Symptom:** segfault at the moment of assignment.

**Cause:** compiler bug parsing complex expressions on the right-hand side of an assignment to an array element.

**Safe pattern:** use an intermediate variable to evaluate the expression, then assign to the array.

```c
class Detector
{
    bool m_IsInside[3];

    // bad — crash
    void TestBad(int index, vector a, vector b, float distSq)
    {
        m_IsInside[index] = vector.DistanceSq(a, b) <= distSq;
    }

    // good — intermediate variable
    void TestGood(int index, vector a, vector b, float distSq)
    {
        bool isInside = vector.DistanceSq(a, b) <= distSq;
        m_IsInside[index] = isInside;
    }
}
```

Applies to static arrays and `[]` access. The same problem also occurs with `array<T>.Set()`.

---

## 3. `foreach` over a getter's return value

**Symptom:** performance drop on large collections, sometimes incorrect results.

**Cause:** the getter is called on **every iteration** of the loop, not once before it starts. If the getter does work or returns a fresh collection — that work is repeated many times.

**Safe pattern:** assign the getter's result to a local variable before the loop.

```c
class Holder
{
    autoptr TStringArray m_Items = {"A", "B", "C"};

    TStringArray GetItems()
    {
        return m_Items;
    }

    // bad — GetItems() runs on every iteration
    void IterateBad()
    {
        foreach (string item: GetItems()) {
            Print(item);
        }
    }

    // good — assigned to a local variable
    void IterateGood()
    {
        TStringArray items = GetItems();
        foreach (string item: items) {
            Print(item);
        }
    }

    // good — direct field access doesn't suffer from this
    void IterateField()
    {
        foreach (string item: m_Items) {
            Print(item);
        }
    }
}
```

A getter that builds a fresh array of `ref` records is the sharp case: each pass builds a new array, and the temporary being iterated is held by nothing, so its records can be released while the loop is still reading them. The local is what owns the array for the length of the loop.

The rule is about an array of `ref` records returned by value and read straight out of the `foreach` expression. An `out` parameter is the caller's own local, an `array<string>` holds nothing that can be released, and a field read directly is `IterateField` above — none of the three needs a local, and calling one of them a defect is a false finding.

---

## 4. Bitwise operators without parens

**Symptom:** the condition behaves differently from what you expected.

**Cause:** in Enforce Script (as in C/C++), comparison operators have **higher** precedence than bitwise ones. Without explicit parens, `a & b == b` parses as `a & (b == b)`.

**Safe pattern:** always wrap bitwise operations in parens when used in conditions.

```c
int flags = 5;
int mask = 4;

// bad — parses as: if (flags & (mask == mask))
// (mask == mask) is always true → flags & 1 → not what you want
if (flags & mask == mask) {
    // ...
}

// good — explicit parens
if ((flags & mask) == mask) {
    // ...
}
```

---

## 5. `switch` without an outer default-return

**Symptom:** compile error "function must return a value", even though the `default` branch obviously returns one.

**Cause:** the compiler doesn't recognize a `return` inside `default` as a guaranteed return from the function and demands another `return` after the `switch`.

**Safe pattern:** lift the `default` return out and place it after the `switch`.

```c
// bad — compile error
string Map(string input)
{
    switch (input) {
        case "A":
        case "B":
            return "X";
        default:
            return "Y";
    }
    // compiler: function must return a value
}

// good — default-return moved outside
string Map(string input)
{
    switch (input) {
        case "A":
        case "B":
            return "X";
    }

    return "Y";
}
```

---

## 6. `delete` on entities

**Symptom:** game crashes when an entity is deleted via `delete`.

**Cause:** entities are managed by the engine; deleting them from script breaks internal invariants.

**Safe pattern:** use `g_Game.ObjectDelete(entity)` for entities. For non-entity Managed objects — null the reference and let the GC do its job.

```c
// bad — crash
EntityAI item = ...;
delete item;

// good — proper API for deleting an entity
EntityAI item = ...;
g_Game.ObjectDelete(item);

// good — for an ordinary Managed object
ref MyData data = new MyData();
data = null;  // ARC will delete it once the last reference is gone
```

See `memory-refs.md` for the full breakdown of object lifecycle.

---

## 7. `int.MIN` in comparisons

**Symptom:** conditions involving the boundary value `int.MIN` behave unexpectedly.

**Cause:** `int.MIN` (`-2147483648`) is a special value — its negation doesn't fit in `int`, which breaks the arithmetic of comparisons.

**Safe pattern:** don't use `int.MIN` directly in comparisons. If you need to check "minimum possible" — use `int.MIN + 1` as the lower bound, or an explicit sentinel.

```c
// bad — `1 < int.MIN` returns true
if (1 < int.MIN) {
    // executes
}

// bad — same problem with the literal
if (1 < -2147483647) {
    // executes
}

// good — use a valid range
if (value > int.MIN + 1) {
    // ...
}
```

In code dealing with boundary integers, check the range explicitly via `>=` from `int.MIN`, not via `<` or `>` against `int.MIN` itself.

---

## 8. `IsClient()` / `IsServer()` during loading

**Symptom:** client code runs on the server (or vice versa) during mod initialization.

**Cause:** during game loading, `IsClient()` returns `false` on the client, and `IsServer()` returns `true` — both lie until loading completes.

**Safe pattern:** in init/load code, use `g_Game.IsDedicatedServer()`. After loading, `IsClient()` / `IsServer()` work correctly.

```c
// bad — in init code
void Init()
{
    if (g_Game.IsClient()) {
        InitClientStuff();   // won't run on the client
    }
    if (g_Game.IsServer()) {
        InitServerStuff();   // will run on the client too
    }
}

// good — reliable check
void Init()
{
    if (!g_Game.IsDedicatedServer()) {
        InitClientStuff();
    }
    if (g_Game.IsDedicatedServer()) {
        InitServerStuff();
    }
}
```

Work that only shows something — particles, lights, sounds, widgets — checks `!g_Game.IsHeadlessOrDedicatedServer()`. A headless client runs the client's scripts with no renderer, and `!IsDedicatedServer()` alone has it build effects nobody sees.

See `SKILL.md` for the general rule.

---

## 9. Unhelpful compiler error locations

**Symptom:** a compile error points at the wrong file or line — usually at the end of some other `.c` file unrelated to the actual error.

**Cause:** for certain classes of errors (undefined classes from unloaded addons, variable name conflicts), the compiler reports the location of the **last successfully parsed file at EOF**, not the actual error site.

**What to do:**

- If the location looks suspicious — search for the class/variable name from the error text **across the entire project**, not just in the indicated file.
- Verify that all required addons are loaded and available at compile time.
- Look for name collisions across files — variables/classes with the same name in different scopes.
- An error naming a script that is no longer in the source — usually in the packer's lower-case spelling, with `Previously declared here` pointing at the live file — comes from a stale pbo. Under `-filePatching` the game compiles the packed files alongside the loose ones, so a file deleted or renamed in the source keeps compiling until its pbo is rebuilt.

This isn't a bug you can "fix" with a code pattern — it's a quirk of the compiler that you need to know about and account for when debugging.

---

## 10. Logs and crash dumps

**Symptom:** confusion when investigating what happened — exception or actual crash.

**Cause:** files named `crash_<date>_<time>.log` are called "crash", but they contain **exceptions**, not actual crashes. Real segfaults produce different crash dumps (platform-specific: minidump on Windows, core dump on Linux).

**What to do:**

- When investigating an issue, check both kinds of logs.
- If `crash_*.log` has content — that's an exception; you can read the stack trace and message.
- If the process died without a `crash_*.log` entry — look for a platform-level crash dump.

---

## 11. `g_Game.SurfaceIsPond/Sea`, `SurfaceRoadY`, `GetObjectsAtPosition`

**Symptom:** performance drop when these APIs are called frequently.

**Cause:** these methods are inefficiently implemented for their stated purposes and are not meant for hot-path use.

**Safe alternatives:**

- For water checks — `g_Game.GetWaterDepth(pos) <= 0` instead of `SurfaceIsPond` / `SurfaceIsSea`.
- For surface y-coordinate — `g_Game.SurfaceY(x, z)` (faster than `SurfaceRoadY`).
- For finding objects — static class arrays, triggers, `GetScene` methods — all faster than `GetObjectsAtPosition` / `GetObjectsAtPosition3D`.

```c
// bad — slow
bool isInWater = g_Game.SurfaceIsPond(pos) || g_Game.SurfaceIsSea(pos);

// good
bool isInWater = g_Game.GetWaterDepth(pos) <= 0;
```

```c
// bad — slow
void GetSurfaceAt(float x, float z, out vector pos)
{
    float y = g_Game.SurfaceRoadY(x, z);
    pos = Vector(x, y, z);
}

// good
vector GetSurfacePosition(float x, float z)
{
    return Vector(x, g_Game.SurfaceY(x, z), z);
}
```

---

## 12. `proto native` vs script methods

**Symptom:** code slowdown, especially in hot paths with frequent small calls.

**Cause:** calling a `proto native` function from script has overhead due to crossing the script/native boundary. For **simple** operations (e.g., returning a global), a script implementation can be **faster**.

**Heuristic:**

- `proto native` is justified when the native implementation does **expensive work** (heavy computations, complex structures, engine-side index lookups).
- For **simple** operations (getters, trivial checks), a script implementation without the boundary overhead is faster.

This is why `proto native CGame GetGame()` was replaced with `DayZGame GetGame() { return g_Game; }` in modern DayZ — the script version with direct global access is faster than a proto native call.

In your own code:

- Don't wrap trivial operations in proto native "for performance" — the boundary overhead eats the benefit.
- Don't try to rewrite proto native methods doing heavy work as script "for performance" — it will be slower.

---

## 13. Trusting client-supplied data on the server

**Symptom:** a modded server is exploited — items spawned, positions teleported, cooldowns skipped — by a player running a patched client.

**Cause:** the server acted on values that arrived from a client without checking them. An RPC payload, an action's parameters, and anything read out of a `ParamsReadContext` are all attacker-controlled: the client that sent them may be modified.

**Safe pattern:** the server re-derives or re-validates every value it acts on. Read the payload, then check ownership, range, distance, and state against what the server already knows before applying anything.

```c
// bad — the payload decides
void OnRPC(PlayerIdentity sender, int rpcType, ParamsReadContext ctx)
{
    Param2<EntityAI, int> data;
    if (ctx.Read(data)) {
        data.param1.SetQuantity(data.param2);
    }
}

// good — the server checks before it acts
void OnRPC(PlayerIdentity sender, int rpcType, ParamsReadContext ctx)
{
    Param2<EntityAI, int> data;
    if (!ctx.Read(data)) {
        return;
    }

    PlayerBase player = GetPlayerByIdentity(sender);
    if (!player || !data.param1) {
        return;
    }
    if (!player.IsInRange(data.param1, MAX_INTERACT_DISTANCE)) {
        return;
    }
    if (data.param2 < 0 || data.param2 > data.param1.GetQuantityMax()) {
        return;
    }

    data.param1.SetQuantity(data.param2);
}
```

The check belongs on the server even when the client already performs it — the client's copy is a UX convenience, not a guard.

---

## 14. Paths that only resolve outside the PBO

**Symptom:** everything works in Workbench and from an unpacked mod folder, then the packed build ships with missing textures, unstyled widgets, or a layout that fails to load.

**Cause:** the path was written against the `P:` drive or the project root rather than against the mod's PBO. Once packed, only PBO-relative paths resolve, and a `.edds` referenced without its GUID resolves by path alone — which changes when the file is packed.

**Safe pattern:** every resource path is PBO-relative and starts with the mod's `dir` from `CfgMods`. Keep the GUID prefix on `.edds` references — it binds to content, not to location, and survives packing.

```c
// bad — absolute project path, dead in the packed build
m_Root = g_Game.GetWorkspace().CreateWidgets("P:/MyMod/gui/layouts/my_menu.layout");

// good — PBO-relative
m_Root = g_Game.GetWorkspace().CreateWidgets("MyMod/gui/layouts/my_menu.layout");
```

```
-- bad — no GUID, resolves by path only
imageTexture "gui/textures/icon.edds"

-- good — GUID survives packing
imageTexture "{0123456789ABCDEF}MyMod/gui/textures/icon.edds"
```

The same applies to `.styles` and `.imageset` entries in `CfgMods` — for the registration block itself, call the Skill tool with "dayz-ui".

---

## 15. File I/O on an RPC handler

**Symptom:** the server stalls in bursts on a populated map. Frame time tracks player count rather than anything the world is doing.

**Cause:** `FileSerializer` is synchronous and runs on the game thread. A handler that reads a record, mutates it and writes it back is a disk round trip per command — usually several, across the actor's file, every affected peer's, and a shared file re-read to answer with. Nothing in the engine rate-limits an RPC, so a modified or simply looping client sets the rate.

**Safe pattern:** three guards, all before the handler reaches the disk.

- **Verify the sender.** `OnRPC` hands you a `PlayerIdentity`; whether that player is in the session's own online table is a separate question, and a handler that never asks acts on identities it has already torn down.
- **Throttle per player**, dropping the stamp where the online entry is dropped, so a reconnecting player is not held by a stamp from their last session.
- **Refuse a no-op before the write.** A setter that reports "changed" for a value that already read that way runs the whole write-and-notify fan-out for nothing.

---

## 16. A mod's block in an entity's saved record

**Symptom:** after a game update, values a mod keeps in a character's record are gone after its first load, though nothing in the mod changed; the log carries a vanilla line such as `---- failed to load PlayerStats ----`.

**Cause:** the record is read in the order it was written, and a read of another type than was written there fails. Vanilla reads its part first. When an update misreads its own older records — a field read without a version check, or a layout registered under the wrong version (`PCOHandlerStats.GetPCO` takes the highest registered at or below the record's) — its `OnStoreLoad` returns false and nothing after its part is read. The character loads with what was read before the failure, and its next save writes the record afresh: whatever came after vanilla's part is lost for good.

**Safe pattern:**
- Open the block with a marker and a block version, written first and read first. A marker that does not match means "no block here": keep the defaults and stop reading. The entity loads with a `Scripted variables corrupted` warning for the unread rest, and its next save writes the block whole again.
- Weigh where the block sits. Appended after vanilla's part, it is lost whenever that part fails to read. Written before it, from an override on `DayZPlayerImplement`, it survives that failure — and a misread of the block then misaligns everything vanilla reads after it.
- Mend an update's misread of older records in a mod, under the define the game sets for that version alone (`DAYZ_<major>_<minor>`): register the layout the update dropped, or guard the new read by `version`. The patch retires itself with the next update.

---

## 17. Per-element work over a list a client sent

**Symptom:** the server's frame time spikes when one player acts on a large selection — deleting, moving or toggling a few hundred records at once — and a modified or looping client holds the tick down by repeating the same command.

**Cause:** the handler walks the client's list and, for every element, searches the server's collection linearly — `array.Find`, a `foreach` comparing ids, a `Remove` or `InsertAt` that has to find its index first. That is N × M steps for one command: a thousand ids against a thousand records is a million steps on the game thread. Where the permission check sits inside the loop, a sender with no right to the collection still makes the server walk all of it before every element is refused. A per-player throttle (entry 15) counts commands, not what each one costs, so it lets this through.

**Safe pattern:** one command costs time linear in what it names, and a refusal costs one lookup.

- Check the sender's right to the collection once, before the loop.
- Bound the list's length on read, at the collection's own ceiling.
- Index the collection once before the loop — a `map` from id to record — and take each element from the index.
- Keep "already handled" in a `map`, not in an array searched with `Find`.
- Remove and insert in one pass at the end, not one `Remove` / `InsertAt` per element.

```c
// bad — N × M, and a sender who may not edit the group is refused per element
void HandleDelete(string senderId, MyGroup group, array<int> ids)
{
    foreach (int id: ids) {
        MyRecord record = group.FindRecord(id);    // walks every record
        if (!record || !group.HasMember(senderId)) {
            continue;
        }
        group.RemoveRecord(record);                // walks again for the index
    }
}

// good — refuse first, index once, rebuild once
void HandleDelete(string senderId, MyGroup group, array<int> ids)
{
    if (!group.HasMember(senderId) || ids.Count() > MyGroup.MAX_RECORDS) {
        return;
    }

    map<int, bool> named = new map<int, bool>();
    foreach (int id: ids) {
        named.Set(id, true);
    }

    array<ref MyRecord> records = group.GetRecords();
    array<ref MyRecord> kept    = {};
    foreach (MyRecord record: records) {
        if (!named.Contains(record.GetId())) {
            kept.Insert(record);
        }
    }

    group.SetRecords(kept);
}
```

The same shape costs the client too: a menu that applies one change to a thousand selected rows by looking each one up freezes the player's frame before the command is even sent.
