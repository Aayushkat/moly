import { useState } from 'react'
import { Card } from './Card'
import { Button } from './Button'
import { HoverMenu } from './HoverMenu'
import { SchemeProbe } from './SchemeProbe'

export function App(): React.JSX.Element {
  const [count, setCount] = useState(0)
  return (
    <main data-testid="page" className="bg-white dark:bg-slate-900">
      <h1 data-testid="title" className="text-2xl font-bold">
        Plans
      </h1>
      <p data-testid="lead" className="text-sm text-slate-600">
        Pick a plan
      </p>
      <Card title="Basic" />
      <Card title="Pro" />
      <ul data-testid="list" className="space-y-2">
        {[1, 2, 3, 4, 5].map((item) => (
          <li key={item} className="item rounded border p-2">
            Item {item}
          </li>
        ))}
      </ul>
      <HoverMenu />
      <Button data-testid="cta">Buy</Button>
      <SchemeProbe />
      <button data-testid="counter" onClick={() => setCount(count + 1)}>
        {count}
      </button>
      <div
        data-testid="spinner"
        className="size-6 animate-spin rounded-full border-2 border-t-transparent"
      />
      <div className="h-[2000px]" />
    </main>
  )
}
