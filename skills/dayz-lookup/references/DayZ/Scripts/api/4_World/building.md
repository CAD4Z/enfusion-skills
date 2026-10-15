`4_World` — construction. Sources: `entities/itembase/basebuildingbase.c`, `classes/constructionbase.c`, `classes/basebuilding/construction.c`

### Architecture

`BaseBuildingBase extends ItemBase` owns a `Construction` (`GetConstruction()`) which manages `ConstructionPart` entries from the config. The build logic — building, dismantling, destroying, the checks and materials below — lives on `ConstructionBase`, which `Construction` extends and `Rebuilding` (the rebuildable houses) shares; `EntityAI.GetConstructionBasic()` reaches the construction of any entity that has one.

```
BaseBuildingBase
 └── GetConstruction(): Construction : ConstructionBase : ConstructionBasic
      └── map<string, ConstructionPart>  // keyed by part name
```

### ConstructionPart

A part's config data lives on its `ConstructionPartTypeData`, shared by every instance of the type; read it through the part.

| Getter | Description |
|------|----------|
| `GetPartName()` | Part name |
| `GetMainPartName()` | Category (Level) |
| `GetId()` | 1–93, used for bit sync |
| `IsBuilt()` | Whether it has been built |
| `IsBase()` | Base part (first, used when placing) |
| `IsGate()` | Gate |
| `GetRequiredParts()` | Dependencies (must already be built) |

### Synchronization

Three `int` bitmasks (`m_SyncParts01/02/03`), supporting up to 93 parts (31 per int). `RegisterPartForSync(id)` sets the bit → `SetSynchDirty()` → the client reads the masks → `ShowConstructionPartPhysics()` / `HideConstructionPartPhysics()`.

### Configuration (CfgVehicles)

```
CfgVehicles MyFence Construction {
    Level1 {
        wall_base {
            name = "Wall Base";
            id = 1;
            is_base = 1;
            show_on_init = 0;
            required_parts[] = {};
            conflicted_parts[] = {};
            Materials {
                Material_0 { slot_name = "WoodLog"; quantity = 4; lockable = 1; }
            }
        }
    }
}
```

### Construction lifecycle

#### Building (server)

```
ConstructionBase.BuildPartServer(player, part_name, action_id)
 1. Reset damage zone health
 2. TakeMaterialsServer() — consume/lock materials
 3. → BaseBuildingBase.OnPartBuiltServer()
     ├── If base part → SetBaseState(true)
     ├── RegisterPartForSync() + SetSynchDirty()
     ├── UpdateNavmesh()
     └── UpdateVisuals()
```

#### Dismantling (server)

```
ConstructionBase.DismantlePartServer()
 1. ReceiveMaterialsServer() — return materials to the player
 2. DropNonUsableMaterialsServer() — drop the unusable ones
 3. → BaseBuildingBase.OnPartDismantledServer()
     └── If base part → DestroyConstruction() (ObjectDelete, 200ms)
```

#### Destruction (server)

```
Construction.DestroyPartServer()  // overrides ConstructionBase's
 1. DestroyMaterialsServer() — remove locked materials
 2. → BaseBuildingBase.OnPartDestroyedServer()
     └── DestroyConnectedParts() — cascading destruction of dependents
```

On `EEHealthLevelChanged` → `STATE_RUINED` → automatic `DestroyPartServer()`.

### Build check (`CanBuildPart`)

All conditions:
1. Part is not built
2. `HasRequiredPart()` — all dependencies are built
3. `!HasConflictPart()` — no conflicting parts
4. `HasMaterials()` — all slots are filled
5. `!MaterialIsRuined()` — materials are not ruined
6. `CanUseToolToBuildPart()` — appropriate tool

### Materials

Materials are items in the construction's inventory slots. `lockable=1` — locked once built (cannot be removed). Repair costs `REPAIR_MATERIAL_PERCENTAGE = 0.15` (15%) of the build cost.

### Overridable BaseBuildingBase methods

| Method | Purpose |
|-------|------------|
| `GetConstructionKitType()` | Kit classname (e.g. `"FenceKit"`) |
| `OnPartBuiltServer(Man, string, int)` | Hook after build |
| `OnPartBuiltClient(string, int)` | Client — sounds |
| `OnPartDismantledServer(Man, string, int)` | Hook after dismantle |
| `OnPartDestroyedServer(Man, string, int, bool)` | Hook after destruction |
| `UpdateVisuals()` | Refresh visuals |
| `IsOpened()` | Gate state |
