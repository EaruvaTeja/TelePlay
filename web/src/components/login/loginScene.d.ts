export interface LoginSceneRefs {
  root: HTMLElement;
  page: HTMLElement;
  scene: HTMLCanvasElement;
  cvTop: HTMLCanvasElement;
  cvBottom: HTMLCanvasElement;
}

/** Starts the background scene. Returns a cleanup that stops the loop and removes every listener. */
export function startLoginScene(refs: LoginSceneRefs): () => void;
