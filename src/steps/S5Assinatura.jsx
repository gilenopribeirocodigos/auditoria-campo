import { useRef, useEffect, useState } from 'react'
import { NavBar, Alert, CampoColaboradorEnvolvido } from '../components/Shared.jsx'

export function PainelAssinatura({ label, nome, onNome, assinatura, onAssinatura, obrigatorio }) {
  const canvasRef = useRef(null)
  const drawing = useRef(false)
  const [signed, setSigned] = useState(!!assinatura)

  useEffect(() => {
    const c = canvasRef.current
    if (!c) return
    const ctx = c.getContext('2d')
    ctx.strokeStyle = '#1e293b'
    ctx.lineWidth = 2.5
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    if (assinatura) {
      const img = new Image()
      img.onload = () => ctx.drawImage(img, 0, 0)
      img.src = assinatura
    }
  }, [])

  const getPos = (e, c) => {
    const rect = c.getBoundingClientRect()
    const scaleX = c.width / rect.width
    const scaleY = c.height / rect.height
    if (e.touches) return {
      x: (e.touches[0].clientX - rect.left) * scaleX,
      y: (e.touches[0].clientY - rect.top) * scaleY,
    }
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    }
  }

  // traced marca se algum lineTo/stroke de fato aconteceu durante o gesto
  // atual — sem isso, um simples toque sem arrastar (mousedown+mouseup no
  // mesmo ponto) já disparava endDraw() e salvava o canvas em branco como
  // assinatura válida.
  const traced = useRef(false)
  const startDraw = e => {
    e.preventDefault(); drawing.current = true; traced.current = false
    const c = canvasRef.current; const ctx = c.getContext('2d')
    const p = getPos(e, c); ctx.beginPath(); ctx.moveTo(p.x, p.y)
  }
  const draw = e => {
    e.preventDefault(); if (!drawing.current) return
    const c = canvasRef.current; const ctx = c.getContext('2d')
    const p = getPos(e, c); ctx.lineTo(p.x, p.y); ctx.stroke()
    traced.current = true
  }
  const endDraw = e => {
    e.preventDefault(); if (!drawing.current) return
    drawing.current = false
    if (!traced.current) return
    const dataURL = canvasRef.current.toDataURL()
    onAssinatura(dataURL); setSigned(true)
  }
  const limpar = () => {
    canvasRef.current.getContext('2d').clearRect(0, 0, 560, 150)
    onAssinatura(null); setSigned(false)
  }

  return (
    <div style={{
      background: '#fff', borderRadius: 14,
      border: `1.5px solid ${signed ? '#86efac' : obrigatorio ? '#fcd34d' : '#e2e8f0'}`,
      padding: 14, marginBottom: 14,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <span style={{
          fontSize: 11, fontWeight: 700, padding: '2px 10px', borderRadius: 20,
          background: obrigatorio ? '#fef3c7' : '#f1f5f9',
          color: obrigatorio ? '#92400e' : '#64748b',
        }}>
          {label} {obrigatorio ? '— obrigatório' : '— opcional'}
        </span>
        {signed && <span style={{ fontSize: 11, color: '#16a34a', fontWeight: 700 }}>✓ Assinado</span>}
      </div>

      <CampoColaboradorEnvolvido
        label={`Nome do ${label}`}
        value={nome}
        onChange={onNome}
        placeholder="Nome completo"
      />

      <p style={{ fontSize: 12, color: '#64748b', marginBottom: 6 }}>
        {signed ? 'Assinatura registrada — desenhe novamente para alterar:' : 'Assine abaixo:'}
      </p>
      <canvas
        ref={canvasRef}
        width={560} height={150}
        className="signature-canvas"
        onMouseDown={startDraw} onMouseMove={draw} onMouseUp={endDraw} onMouseLeave={endDraw}
        onTouchStart={startDraw} onTouchMove={draw} onTouchEnd={endDraw}
      />
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6 }}>
        <p style={{ fontSize: 11, color: '#94a3b8' }}>Use o dedo para assinar</p>
        <button onClick={limpar} style={{ fontSize: 12, color: '#ef4444', textDecoration: 'underline', padding: 0, background: 'none', border: 'none', cursor: 'pointer' }}>
          Limpar
        </button>
      </div>
    </div>
  )
}

export default function S5Assinatura({ form, upd, next, prev }) {
  // Pós Serviço: assinatura totalmente opcional (eletricista não está presente)
  // Desempenho: assinatura do Eletricista 1 obrigatória
  const isPosServico = form.tipoAuditoria === 'POS_SERVICO'
  const ok = isPosServico ? true : !!form.assinatura

  return (
    <div>
      {isPosServico && (
        <div style={{
          background: '#eff6ff', border: '1px solid #bfdbfe',
          borderRadius: 10, padding: '10px 14px', marginBottom: 14,
          fontSize: 13, color: '#1e40af',
        }}>
          ℹ️ Auditoria Pós Serviço — assinatura <strong>opcional</strong> pois o eletricista pode não estar presente.
        </div>
      )}

      <PainelAssinatura
        label="Eletricista 1"
        nome={form.nomeEletricista}
        onNome={v => upd('nomeEletricista', v)}
        assinatura={form.assinatura}
        onAssinatura={v => upd('assinatura', v)}
        obrigatorio={!isPosServico}
      />

      <PainelAssinatura
        label="Eletricista 2"
        nome={form.nomeEletricista2 || ''}
        onNome={v => upd('nomeEletricista2', v)}
        assinatura={form.assinatura2 || null}
        onAssinatura={v => upd('assinatura2', v)}
        obrigatorio={false}
      />

      <Alert type="warning">
        ⚠️ Ao assinar, o eletricista declara ciência da auditoria realizada pelo supervisor de campo{' '}
        <strong>{form.fiscal || '(supervisor de campo)'}</strong> em {form.data} às {form.hora}.
      </Alert>

      <div style={{ height: 80 }} />
      <NavBar onPrev={prev} onNext={ok ? next : undefined} nextDisabled={!ok} nextLabel="Ver Resultado →" />
    </div>
  )
}
