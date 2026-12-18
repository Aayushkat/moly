export function Card({ title }: { title: string }): React.JSX.Element {
  return (
    <section className="rounded-lg p-4 shadow">
      <h2>{title}</h2>
      <button data-testid="card-action" className="px-4 py-2 bg-brand-500 text-white">
        Choose
      </button>
    </section>
  )
}
