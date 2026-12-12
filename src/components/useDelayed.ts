import { useEffect, useState } from 'react'

export function useDelayed(active: boolean, delay = 150) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (!active) {
      setVisible(false)
      return
    }
    const timer = setTimeout(() => setVisible(true), delay)
    return () => clearTimeout(timer)
  }, [active, delay])
  return active && visible
}
