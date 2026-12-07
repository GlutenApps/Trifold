import type { Scene } from '@trifold/schema';

/**
 * A change to the map's scene, as MapEditor's `patch` takes it: the fields to set, or a function
 * that works them out from the scene as it is when the change lands. An action that waits (a
 * save, a file dialog, the compendium) uses the function, so tokens added or moved meanwhile, by
 * the DM or a player's phone, are kept.
 */
export type ScenePatch = Partial<Scene> | ((latest: Scene) => Partial<Scene>);

/** A whole new scene, or one worked out from the scene as it is when it lands. */
export type SceneCommit = Scene | ((latest: Scene) => Scene);
