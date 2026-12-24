export function ErrorCarga({ que, mensaje }: { que: string; mensaje?: string }) {
  return (
    <div role="alert" className="card p-5 text-sm">
      <p className="font-semibold text-red">No se pudieron cargar {que}.</p>
      <p className="mt-1 text-muted">{mensaje ?? "La base no devolvió datos."} Recarga la página para volver a intentar.</p>
    </div>
  );
}
