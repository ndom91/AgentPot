import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/')({
  component: Home,
})

function Home() {
  return (
    <main>
      <h1>AgentPot</h1>
      <p>Application scaffold.</p>
    </main>
  )
}
