import { useEffect } from 'react'

/**
 * Stops the browser's own zoom (Ctrl/Cmd + wheel, and trackpad pinch, which fires
 * wheel events with ctrlKey=true) from scaling the application chrome.
 *
 * Only the canvas is allowed to zoom — via its own handler — so the toolbar,
 * rails and panels always stay at 100%.
 */
export function useBlockBrowserZoom(): void {
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) e.preventDefault()
    }
    // Safari's pinch gesture needs these too.
    const onGesture = (e: Event) => e.preventDefault()

    window.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('gesturestart', onGesture)
    window.addEventListener('gesturechange', onGesture)
    return () => {
      window.removeEventListener('wheel', onWheel)
      window.removeEventListener('gesturestart', onGesture)
      window.removeEventListener('gesturechange', onGesture)
    }
  }, [])
}
