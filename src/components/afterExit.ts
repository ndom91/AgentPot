// Conditionally rendered panels need to stay mounted until their own exit finishes.
export function afterExit(element: HTMLElement, unmount: () => void) {
  const animations = element.getAnimations()
  if (!animations.length) return unmount()
  void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
    if (element.isConnected && !element.matches('dialog[open]')) unmount()
  })
}
