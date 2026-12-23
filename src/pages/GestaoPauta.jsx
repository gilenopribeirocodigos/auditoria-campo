import { useState, useEffect, useRef, useMemo } from 'react'
import { listarPautas, criarPauta, atualizarPauta, deletarPauta, pararRecorrenciaPauta, cancelarPendentesDaRecorrencia } from '../lib/pautas.js'
import { supabase } from '../lib/supabase.js'
import { gerarNumeroAS, numeroASDaPauta } from '../lib/numeroAS.js'
import { isAdmin, temPermissao } from '../lib/auth.js'
import * as XLSX from 'xlsx'
import {
  useFiltrosOperacionais,
  PainelFiltros,
  LABEL_STYLE,
  INPUT_STYLE,
} from '../components/PainelFiltros.jsx'
import { CarregandoHexagono, SearchSelect } from '../components/Shared.jsx'
import { listarMotivos as listarMotivosAuditoria } from '../lib/motivosAuditoria.js'
import MotivosAuditoria from './MotivosAuditoria.jsx'

const TIPOS_SERVICO     = ['CORTE', 'ANEXO', 'RELIGA', 'EMERGENCIAL', 'PERDAS']
const RECORRENCIAS      = ['UNICA', 'DIARIA', 'SEMANAL']
const RECORRENCIA_LABEL = { UNICA: 'Única', DIARIA: 'Diária', SEMANAL: 'Semanal' }

// Valor especial tratado em código (habilita QTDE CABOS OS + foto extra em
// S4Fotos.jsx/checklists.js) — não é editável no cadastro de motivos.
const MOTIVO_MATERIAL_APLICADO = 'MATERIAL APLICADO EM CAMPO'

const FORM_VAZIO = {
  prefixo: '', fiscal_login: '', data_prevista: new Date().toISOString().split('T')[0],
  tipo_servico: 'CORTE', tipo_auditoria: 'DESEMPENHO',
  recorrencia: 'UNICA', recorrencia_max_execucoes: '', recorrencia_fim_data: '',
  observacao: '', os: '', uc: '',
  motivo_auditoria: '', qtde_cabos_os: '',
  latitude: '', longitude: '', cidade: '', bairro: '', endereco_referencia: '',
  data_os: '', prioridade_execucao: '',
  matricula_eletricista1: '', matricula_eletricista2: '',
  nome_eletricista: '', nome_eletricista2: '',
  numero_as: '',
}

function normalizarDecimalTexto(valor) {
  const texto = String(valor ?? '').replace(',', '.').replace(/[^\d.]/g, '')
  const [inteiro, ...decimais] = texto.split('.')
  return decimais.length > 0 ? `${inteiro}.${decimais.join('')}` : inteiro
}

function normalizarDecimalAssinadoTexto(valor) {
  let texto = String(valor ?? '').replace(',', '.').replace(/[^\d.-]/g, '')
  const negativo = texto.trim().startsWith('-')
  texto = texto.replace(/-/g, '')
  const [inteiro, ...decimais] = texto.split('.')
  const base = decimais.length > 0 ? `${inteiro}.${decimais.join('')}` : inteiro
  return `${negativo ? '-' : ''}${base}`
}

function decimalOuNull(valor) {
  const texto = normalizarDecimalTexto(valor)
  if (!texto) return null
  const numero = Number(texto)
  return Number.isFinite(numero) ? numero : null
}

function decimalAssinadoOuNull(valor) {
  const texto = normalizarDecimalAssinadoTexto(valor)
  if (!texto || texto === '-') return null
  const numero = Number(texto)
  return Number.isFinite(numero) ? numero : null
}

function inteiroOuNull(valor) {
  const numero = parseInt(String(valor ?? '').replace(/[^\d]/g, ''), 10)
  return Number.isFinite(numero) && numero > 0 ? numero : null
}

function normalizarDataOuNull(valor) {
  let data = limparTexto(valor)
  if (!data) return null
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(data)) {
    const [d, m, a] = data.split('/')
    data = `${a}-${m}-${d}`
  }
  return /^\d{4}-\d{2}-\d{2}$/.test(data) ? data : null
}

function limparTexto(texto) {
  if (texto === null || texto === undefined) return ''
  return String(texto)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[–—−]/g, '-')
    .replace(/[""]/g, '"')
    .replace(/['']/g, "'")
    .replace(/[^\x20-\x7E]/g, '')
    .trim()
}

function statusCor(s) {
  return {
    PENDENTE:  { bg: '#fef3c7', color: '#92400e', label: '⏳ Pendente'  },
    CONCLUIDA: { bg: '#dcfce7', color: '#15803d', label: '✅ Concluída' },
    CANCELADA: { bg: '#fee2e2', color: '#dc2626', label: '❌ Cancelada' },
    VENCIDA:   { bg: '#fce7f3', color: '#9d174d', label: '🚨 Vencida'  },
  }[s] || { bg: '#f1f5f9', color: '#374151', label: s }
}

function calcStatus(p) {
  if (p.status !== 'PENDENTE') return p.status
  const hoje = new Date().toISOString().split('T')[0]
  if (p.data_prevista < hoje) return 'VENCIDA'
  return 'PENDENTE'
}

function temCoordenadasPauta(p) {
  return p?.latitude !== null && p?.latitude !== undefined && p?.latitude !== '' &&
    p?.longitude !== null && p?.longitude !== undefined && p?.longitude !== ''
}

function textoPadrao(valor) {
  return limparTexto(valor).toLocaleUpperCase('pt-BR')
}

function localPauta(p) {
  return [p?.cidade, p?.bairro].map(textoPadrao).filter(Boolean).join('/')
}

async function buscarEnderecoPorCoordenadas(latitude, longitude) {
  const lat = decimalAssinadoOuNull(latitude)
  const lng = decimalAssinadoOuNull(longitude)
  if (lat === null || lng === null) return null

  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&accept-language=pt-BR`
  const res = await fetch(url)
  if (!res.ok) throw new Error('Nao foi possivel consultar o endereco pelas coordenadas.')

  const data = await res.json()
  const addr = data.address || {}
  const cidade = addr.city || addr.town || addr.village || addr.municipality || addr.county || ''
  const bairro = addr.suburb || addr.neighbourhood || addr.city_district || addr.quarter || addr.district || ''
  const uf = String(addr['ISO3166-2-lvl4'] || addr.state_code || '').split('-').pop() || addr.state || ''
  const cidadeUf = cidade && uf ? `${cidade} - ${uf}` : (cidade || uf)
  const endereco = [
    addr.road || addr.pedestrian || addr.footway || addr.residential,
    addr.house_number,
    bairro,
    cidadeUf,
  ].filter(Boolean).join(', ') || data.display_name || ''

  return {
    cidade: textoPadrao(cidade),
    bairro: textoPadrao(bairro),
    endereco_referencia: textoPadrao(endereco),
  }
}

function linkRotaPauta(p) {
  if (!temCoordenadasPauta(p)) return ''
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${p.latitude},${p.longitude}`)}`
}

function prioridadePauta(p) {
  const n = Number(p?.prioridade_execucao)
  return Number.isFinite(n) && n > 0 ? n : null
}

function ordenarPautasExecucao(a, b) {
  const pa = prioridadePauta(a)
  const pb = prioridadePauta(b)
  if (pa !== null || pb !== null) return (pa ?? 999999) - (pb ?? 999999)
  return String(a.data_prevista || '').localeCompare(String(b.data_prevista || '')) ||
    String(a.prefixo || '').localeCompare(String(b.prefixo || ''))
}

function statusConclusaoPauta(pauta, auditoria) {
  const status = String(pauta?.status || '').toUpperCase()
  if (status === 'CANCELADA') return 'CANCELADA'
  if (status === 'CONCLUIDA' || pauta?.auditoria_id || auditoria?.id) return 'CONCLUIDA'
  const dataPrevista = pauta?.data_prevista || auditoria?.data_auditoria || ''
  if (!dataPrevista) return ''
  const hoje = new Date().toISOString().split('T')[0]
  return dataPrevista < hoje ? 'PENDENTE VENCIDA' : 'PENDENTE NO PRAZO'
}

function separarDataHora(valor) {
  if (!valor) return { data: '', hora: '' }
  const texto = String(valor)
  if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) return { data: texto, hora: '' }
  const data = new Date(texto)
  if (!Number.isNaN(data.getTime())) {
    const partes = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'America/Fortaleza',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hour12: false,
    }).formatToParts(data)
    const valorParte = tipo => partes.find(p => p.type === tipo)?.value || ''
    return {
      data: `${valorParte('year')}-${valorParte('month')}-${valorParte('day')}`,
      hora: `${valorParte('hour')}:${valorParte('minute')}:${valorParte('second')}`,
    }
  }
  const [dataTexto, horaTexto = ''] = texto.split(/[T ]/)
  return { data: dataTexto || '', hora: horaTexto.slice(0, 8) }
}

function parseCsvLinhas(texto) {
  const linhas = texto.trim().split('\n').filter(l => l.trim())
  if (linhas.length < 2) return []
  const header = linhas[0]
  const sep = header.includes(';') ? ';' : header.includes('\t') ? '\t' : ','
  const cols = header.split(sep).map(c => c.trim().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '_')
  )
  return linhas.slice(1).map(row => {
    const vals = row.split(sep)
    return cols.reduce((a, c, i) => ({ ...a, [c]: (vals[i] || '').trim() }), {})
  })
}

function normalizarPauta(obj, motivosValidos = []) {
  const c = Object.fromEntries(
    Object.entries(obj || {}).map(([k, v]) => [k, limparTexto(v)])
  )
  const ts = (c.tipo_servico || '').toUpperCase()
  const tipoServico = TIPOS_SERVICO.includes(ts) ? ts : 'CORTE'
  const ta = (c.tipo_auditoria || '').toUpperCase()
  const tipoAuditoria = ta.includes('POS') ? 'POS_SERVICO' : 'DESEMPENHO'
  const rc = (c.recorrencia || '').toUpperCase()
  const recorrencia = ['UNICA','DIARIA','SEMANAL'].includes(rc) ? rc : 'UNICA'
  const ma = (c.motivo_auditoria || '').toUpperCase()
  const motivoAuditoria = motivosValidos.includes(ma) ? ma : ''
  let data = normalizarDataOuNull(c.data_prevista) || ''
  if (!data) data = new Date().toISOString().split('T')[0]
  return {
    prefixo:                (c.prefixo || '').toUpperCase(),
    fiscal_login:           (c.fiscal_login || c.fiscal || '').toLowerCase(),
    data_prevista:          data,
    tipo_servico:           tipoServico,
    tipo_auditoria:         tipoAuditoria,
    recorrencia,
    observacao:             c.observacao || '',
    motivo_auditoria:       motivoAuditoria,
    qtde_cabos_os:          motivoAuditoria === MOTIVO_MATERIAL_APLICADO
      ? decimalOuNull(c.qtde_cabos_os || c.qtde_cabo_os || c.qtd_cabos_os || c.qtd_cabo_os)
      : null,
    os:                     c.os || '',
    uc:                     c.uc || '',
    latitude:               decimalAssinadoOuNull(c.latitude || c.lat),
    longitude:              decimalAssinadoOuNull(c.longitude || c.lng || c.long),
    cidade:                 c.cidade || '',
    bairro:                 c.bairro || '',
    endereco_referencia:    c.endereco_referencia || c.endereco || c.endereco_os || '',
    data_os:                normalizarDataOuNull(c.data_os || c.data_da_os),
    prioridade_execucao:    inteiroOuNull(c.prioridade_execucao || c.prioridade || c.ordem_prioridade),
    matricula_eletricista1: (c.matricula_eletricista1 || c.matricula_eletricista || '').replace(/\D/g, ''),
    matricula_eletricista2: (c.matricula_eletricista2 || '').replace(/\D/g, ''),
    nome_eletricista:       '',
    nome_eletricista2:      '',
    status:                 'PENDENTE',
  }
}

// ── Campo de Prefixo com validação online/offline ─────────────────────────────
// Online  → só aceita prefixo escolhido da lista (busca em estrutura_equipes)
// Offline → digitação livre (sem internet não dá pra validar)
function PrefixoInputValidado({ value, onChange, onValidChange }) {
  const [sugestoes,    setSugestoes]    = useState([])
  const [aberto,       setAberto]       = useState(false)
  const [valido,       setValido]       = useState(false)
  const [buscando,     setBuscando]     = useState(false)
  const [semResultado, setSemResultado] = useState(false)
  const offline = !navigator.onLine
  const ref = useRef(null)

  // Avisa o pai sempre que o estado de validade muda
  useEffect(() => { onValidChange(valido || offline) }, [valido, offline])

  // Se o modal abrir com um prefixo já preenchido (modo editar), valida silenciosamente
  useEffect(() => {
    if (!value) return
    if (offline) { setValido(true); return }
    supabase.from('estrutura_equipes')
      .select('prefixo').eq('prefixo', value).limit(1)
      .then(({ data }) => setValido(!!(data && data.length > 0)))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []) // só na montagem do modal

  useEffect(() => {
    const handler = e => { if (ref.current && !ref.current.contains(e.target)) setAberto(false) }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const handleChange = async (v) => {
    const upper = v.toUpperCase()
    onChange(upper)
    setValido(false)
    setSemResultado(false)

    if (offline) {
      setValido(true)
      setSugestoes([])
      setAberto(false)
      return
    }

    if (upper.length < 2) { setSugestoes([]); setAberto(false); return }

    setBuscando(true)
    const { data } = await supabase
      .from('estrutura_equipes').select('prefixo')
      .ilike('prefixo', `%${upper}%`).order('prefixo').limit(10)
    setBuscando(false)
    const lista = [...new Set((data || []).map(r => r.prefixo))]
    setSugestoes(lista)
    setAberto(lista.length > 0)
    setSemResultado(lista.length === 0 && upper.length >= 2)
  }

  const handleSelect = (v) => {
    onChange(v)
    setValido(true)
    setSugestoes([])
    setAberto(false)
    setSemResultado(false)
  }

  const borderColor = valido ? '#16a34a' : (value && !offline) ? '#dc2626' : '#e2e8f0'
  const bgColor     = valido ? '#f0fdf4' : (value && !offline && !valido) ? '#fef2f2' : '#fff'

  return (
    <div className="form-group" style={{ position: 'relative' }} ref={ref}>
      <label className="form-label">Prefixo da Equipe *</label>
      <div style={{ position: 'relative' }}>
        <input
          className="form-input"
          value={value}
          onChange={e => handleChange(e.target.value)}
          onFocus={() => sugestoes.length > 0 && setAberto(true)}
          placeholder={offline ? 'Offline — digite o prefixo manualmente' : 'Digite para buscar (ex: PI-THE-C001M)'}
          autoComplete="off"
          style={{
            borderColor,
            background: bgColor,
            paddingRight: 36,
            transition: 'border-color 0.2s, background 0.2s',
          }}
        />
        <span style={{
          position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)',
          fontSize: 16, pointerEvents: 'none',
        }}>
          {offline     ? '📵'
           : buscando  ? '⏳'
           : valido    ? '✅'
           : value && value.length >= 2 ? '❌' : '🔍'}
        </span>
      </div>

      {/* Dropdown */}
      {aberto && sugestoes.length > 0 && (
        <div style={{
          position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 300,
          background: '#fff', border: '1.5px solid #bfdbfe', borderRadius: 10,
          boxShadow: '0 8px 24px rgba(0,0,0,0.14)', maxHeight: 220, overflowY: 'auto',
        }}>
          {sugestoes.map((s, i) => (
            <button key={i} onMouseDown={() => handleSelect(s)} style={{
              display: 'block', width: '100%', padding: '11px 14px', textAlign: 'left',
              background: 'none', border: 'none',
              borderBottom: i < sugestoes.length - 1 ? '1px solid #f1f5f9' : 'none',
              fontSize: 13, fontWeight: 700, color: '#1e293b', cursor: 'pointer',
              fontFamily: '"Courier New", monospace', letterSpacing: 0.5,
            }}
              onMouseEnter={e => e.currentTarget.style.background = '#eff6ff'}
              onMouseLeave={e => e.currentTarget.style.background = 'none'}
            >{s}</button>
          ))}
        </div>
      )}

      {/* Feedback */}
      {offline && (
        <p style={{ fontSize: 11, color: '#92400e', marginTop: 4, fontWeight: 600 }}>
          📵 Offline — prefixo salvo sem validação. Use o padrão correto (ex: PI-THE-C001M).
        </p>
      )}
      {!offline && valido && (
        <p style={{ fontSize: 11, color: '#16a34a', marginTop: 4, fontWeight: 600 }}>
          ✅ Prefixo encontrado na base de dados.
        </p>
      )}
      {!offline && semResultado && value && value.length >= 2 && (
        <p style={{ fontSize: 11, color: '#dc2626', marginTop: 4, fontWeight: 600 }}>
          ❌ Prefixo não encontrado. Verifique o padrão (ex: PI-THE-C001M).
        </p>
      )}
      {!offline && !valido && value && value.length >= 2 && !semResultado && !buscando && sugestoes.length > 0 && (
        <p style={{ fontSize: 11, color: '#d97706', marginTop: 4, fontWeight: 600 }}>
          ☝️ Selecione um prefixo da lista para salvar.
        </p>
      )}
    </div>
  )
}

export default function GestaoPauta({ usuarioLogado, onVoltar }) {
  const filtros = useFiltrosOperacionais({ inicializarMes: true, usuarioLogado })

  const [pautas,       setPautas]       = useState([])
  const [fiscais,      setFiscais]      = useState([])
  const [loading,      setLoading]      = useState(true)
  const [modal,        setModal]        = useState(false)
  const [editando,     setEditando]     = useState(null)
  const [formData,     setFormData]     = useState(FORM_VAZIO)
  const [salvando,     setSalvando]     = useState(false)
  const [erro,         setErro]         = useState('')
  const [statusTab,    setStatusTab]    = useState('TODOS')
  const [verSoSemPrazo, setVerSoSemPrazo] = useState(false)
  const [csvModal,     setCsvModal]     = useState(false)
  const [csvTexto,     setCsvTexto]     = useState('')
  const [csvStatus,    setCsvStatus]    = useState('')
  const [csvPreview,   setCsvPreview]   = useState([])
  const [baixandoNcs,  setBaixandoNcs]  = useState(false)
  const [numeroASFiltro, setNumeroASFiltro] = useState('')
  const [geoStatus,    setGeoStatus]    = useState('')
  // ── Novo estado: prefixo validado no modal ──
  const [prefixoValido, setPrefixoValido] = useState(false)
  const [motivosAuditoria, setMotivosAuditoria] = useState([])
  const [mostrarMotivos,   setMostrarMotivos]   = useState(false)

  const intervalRef = useRef(null)
  const fileRef     = useRef(null)

  const admin = isAdmin(usuarioLogado)
  const podeCriar = admin || temPermissao(usuarioLogado, 'pauta_criar')
  const podeImportar = admin || temPermissao(usuarioLogado, 'pauta_importar_csv')
  const podeEditarReprogramar = admin || temPermissao(usuarioLogado, 'pauta_editar_reprogramar')
  const podeCancelar = admin || temPermissao(usuarioLogado, 'pauta_cancelar')
  const podeExcluir = admin || temPermissao(usuarioLogado, 'pauta_excluir')
  const podeCadastrarMotivos = admin || temPermissao(usuarioLogado, 'pauta_cadastrar_motivos')

  const carregarMotivosAuditoria = async () => {
    try {
      setMotivosAuditoria((await listarMotivosAuditoria()).map(m => m.motivo))
    } catch (e) {
      console.error('Erro ao carregar motivos da auditoria:', e)
    }
  }

  useEffect(() => { carregarMotivosAuditoria() }, [])

  const dadosCriacaoPauta = () => {
    const createdAt = new Date().toISOString()
    const geracao = separarDataHora(createdAt)
    return {
      usuario_criacao: usuarioLogado?.login || usuarioLogado?.nome || usuarioLogado?.matricula || '',
      data_geracao: geracao.data,
      hora_geracao: geracao.hora,
      created_at: createdAt,
      numero_as: gerarNumeroAS(),
    }
  }

  const carregar = async () => {
    setLoading(true)
    try {
      const todas = await listarPautas()
      setPautas(todas)
      const { data } = await supabase
        .from('usuarios').select('nome, login')
        .eq('status', 'ATIVO').order('nome')
      setFiscais(data || [])
    } catch (e) { setErro(e.message) }
    finally { setLoading(false) }
  }

  useEffect(() => { carregar() }, [])

  useEffect(() => {
    intervalRef.current = setInterval(() => { carregar() }, 20000)
    return () => clearInterval(intervalRef.current)
  }, [])

  useEffect(() => {
    if (!modal) return
    const lat = decimalAssinadoOuNull(formData.latitude)
    const lng = decimalAssinadoOuNull(formData.longitude)
    if (lat === null || lng === null) {
      setGeoStatus('')
      return
    }

    let cancelado = false
    const timer = setTimeout(async () => {
      setGeoStatus('consultando')
      try {
        const endereco = await buscarEnderecoPorCoordenadas(lat, lng)
        if (cancelado || !endereco) return
        setFormData(f => ({
          ...f,
          cidade: endereco.cidade || f.cidade,
          bairro: endereco.bairro || f.bairro,
          endereco_referencia: endereco.endereco_referencia || f.endereco_referencia,
        }))
        setGeoStatus('ok')
      } catch {
        if (!cancelado) setGeoStatus('erro')
      }
    }, 900)

    return () => {
      cancelado = true
      clearTimeout(timer)
    }
  }, [modal, formData.latitude, formData.longitude])

  const upd       = (k, v) => setFormData(f => ({ ...f, [k]: v }))
  const abrirNovo = () => {
    if (!podeCriar) { setErro('Seu perfil nao possui permissao para criar pauta.'); return }
    setEditando(null)
    setFormData({ ...FORM_VAZIO })
    setPrefixoValido(false)
    setGeoStatus('')
    setErro('')
    setModal(true)
  }
  const abrirEditar = p => {
    if (!podeEditarReprogramar) { setErro('Seu perfil nao possui permissao para editar/reprogramar pauta.'); return }
    setEditando(p)
    setFormData({
      ...FORM_VAZIO,
      ...p,
      os: p.os || '', uc: p.uc || '',
      motivo_auditoria: p.motivo_auditoria || '',
      qtde_cabos_os: p.qtde_cabos_os ?? '',
      latitude: p.latitude ?? '',
      longitude: p.longitude ?? '',
      cidade: p.cidade || '',
      bairro: p.bairro || '',
      endereco_referencia: p.endereco_referencia || '',
      data_os: p.data_os || '',
      prioridade_execucao: p.prioridade_execucao ?? '',
      recorrencia_max_execucoes: p.recorrencia_max_execucoes ?? '',
      recorrencia_fim_data: p.recorrencia_fim_data || '',
    })
    // Ao editar, o prefixo já existe — será validado silenciosamente pelo componente
    setPrefixoValido(false)
    setGeoStatus('')
    setErro('')
    setModal(true)
  }
  const fechar = () => { setModal(false); setErro(''); setPrefixoValido(false); setGeoStatus('') }

  const salvar = async () => {
    if (editando && !podeEditarReprogramar) { setErro('Seu perfil nao possui permissao para editar/reprogramar pauta.'); return }
    if (!editando && !podeCriar) { setErro('Seu perfil nao possui permissao para criar pauta.'); return }
    if (!formData.prefixo || !formData.fiscal_login || !formData.data_prevista) {
      setErro('Prefixo, supervisor de campo e data são obrigatórios.'); return
    }
    // Bloqueia se prefixo não foi validado e há internet
    if (!prefixoValido && navigator.onLine) {
      setErro('Selecione um prefixo válido da lista. O prefixo deve existir na base de dados.'); return
    }
    setSalvando(true); setErro('')
    try {
      const baseLimpo = {
        ...formData,
        prefixo:                limparTexto(formData.prefixo).toUpperCase(),
        observacao:             limparTexto(formData.observacao),
        os:                     limparTexto(formData.os),
        uc:                     limparTexto(formData.uc),
        latitude:               decimalAssinadoOuNull(formData.latitude),
        longitude:              decimalAssinadoOuNull(formData.longitude),
        cidade:                 limparTexto(formData.cidade).toUpperCase(),
        bairro:                 limparTexto(formData.bairro).toUpperCase(),
        endereco_referencia:    limparTexto(formData.endereco_referencia),
        data_os:                normalizarDataOuNull(formData.data_os),
        prioridade_execucao:    inteiroOuNull(formData.prioridade_execucao),
        qtde_cabos_os:          formData.motivo_auditoria === MOTIVO_MATERIAL_APLICADO
          ? decimalOuNull(formData.qtde_cabos_os)
          : null,
        matricula_eletricista1: (formData.matricula_eletricista1 || '').replace(/\D/g, ''),
        matricula_eletricista2: (formData.matricula_eletricista2 || '').replace(/\D/g, ''),
        recorrencia_max_execucoes: formData.recorrencia === 'UNICA' ? null : inteiroOuNull(formData.recorrencia_max_execucoes),
        recorrencia_fim_data:      formData.recorrencia === 'UNICA' ? null : normalizarDataOuNull(formData.recorrencia_fim_data),
      }
      const [enriquecido] = await enriquecerComEletricistas([baseLimpo])
      const payload = enriquecido
      if (editando) {
        await atualizarPauta(editando.id, payload)
      } else {
        await criarPauta({
          ...payload, status: 'PENDENTE', ...dadosCriacaoPauta(),
          recorrencia_origem_id: null, recorrencia_ativa: true, recorrencia_execucoes_geradas: 1,
        })
        setStatusTab('PENDENTE')
      }
      await carregar(); fechar()
    } catch (e) { setErro(e.message) }
    finally { setSalvando(false) }
  }

  const cancelar = async p => {
    if (!podeCancelar) { alert('Seu perfil nao possui permissao para cancelar pauta.'); return }
    if (!window.confirm(`Cancelar pauta ${p.prefixo}?`)) return
    try { await atualizarPauta(p.id, { status: 'CANCELADA' }); await carregar() }
    catch (e) { alert(e.message) }
  }

  // Interrompe a cadeia de recorrência a partir de qualquer pauta dela (a
  // original ou uma já gerada) — só impede novas gerações; as pautas já
  // existentes (pendentes ou concluídas) não são tocadas, a menos que o
  // usuário confirme também no segundo passo.
  const pararRecorrencia = async p => {
    if (!podeCancelar) { alert('Seu perfil nao possui permissao para isso.'); return }
    if (!window.confirm(
      `Parar a recorrência ${RECORRENCIA_LABEL[p.recorrencia] || p.recorrencia} de ${p.prefixo}?\n\n` +
      `Nenhuma pauta nova será gerada a partir de agora. As pautas já criadas por essa recorrência ` +
      `(pendentes ou concluídas) não são afetadas por esta ação.`
    )) return
    try {
      await pararRecorrenciaPauta(p)
      if (window.confirm(
        'Recorrência interrompida.\n\nTambém quer CANCELAR as pautas PENDENTES já geradas por essa ' +
        'recorrência (datas futuras ainda não realizadas)? As já concluídas nunca são afetadas.'
      )) {
        await cancelarPendentesDaRecorrencia(p)
      }
      await carregar()
    } catch (e) { alert(e.message) }
  }

  const excluir = async p => {
    if (!podeExcluir) { alert('Seu perfil nao possui permissao para excluir pauta.'); return }
    if (!window.confirm(`Excluir pauta ${p.prefixo}?`)) return
    try { await deletarPauta(p.id); await carregar() }
    catch (e) { alert(e.message) }
  }

  const pautasFiltradasPainel = useMemo(() => {
    const { ini, fim } = filtros.getDatasQuery()
    const setPermitidos = filtros.prefixosPermitidos
      ? new Set(filtros.prefixosPermitidos)
      : null
    const buscaAS = numeroASFiltro.trim().toUpperCase()
    return pautas.filter(p => {
      if (setPermitidos && !setPermitidos.has(p.prefixo)) return false
      if (ini && p.data_prevista < ini) return false
      if (fim && p.data_prevista > fim) return false
      if (buscaAS && !String(p.numero_as || '').toUpperCase().includes(buscaAS)) return false
      const filtroAtivo =
        filtros.selRegional.length > 0 ||
        filtros.selSupOp.length    > 0 ||
        filtros.selSupCampo.length > 0 ||
        filtros.selPrefixos.length > 0
      if (!filtroAtivo) return true
      const info = filtros.mapPrefixo[p.prefixo]
      if (!info) return false
      if (filtros.selRegional.length > 0 && !filtros.selRegional.includes(info.regional)) return false
      if (filtros.selPrefixos.length > 0 && !filtros.selPrefixos.includes(p.prefixo)) return false
      if (filtros.selSupOp.length    > 0 && !filtros.selSupOp.includes(info.op))      return false
      if (filtros.selSupCampo.length > 0 && !filtros.selSupCampo.includes(info.campo)) return false
      return true
    })
  }, [pautas, numeroASFiltro, filtros.modoPeriodo, filtros.mesAno, filtros.dataIni, filtros.dataFim,
      filtros.selRegional, filtros.selSupOp, filtros.selSupCampo, filtros.selPrefixos, filtros.mapPrefixo,
      filtros.prefixosPermitidos])

  const dataGeracaoPautaMs = p => {
    const valor = p.created_at || p.criado_em || (p.data_geracao ? `${p.data_geracao}T${p.hora_geracao || '00:00:00'}` : '')
    const ts = valor ? new Date(valor).getTime() : 0
    return Number.isFinite(ts) ? ts : 0
  }

  const pautasExibidasNormais = pautasFiltradasPainel
    .filter(p => {
      const s = calcStatus(p)
      if (statusTab === 'TODOS')   return true
      if (statusTab === 'VENCIDA') return s === 'VENCIDA'
      return p.status === statusTab
    })
    .sort((a, b) => dataGeracaoPautaMs(b) - dataGeracaoPautaMs(a) || (Number(b.id) || 0) - (Number(a.id) || 0))

  const counts = {
    PENDENTE:  pautasFiltradasPainel.filter(p => p.status === 'PENDENTE' && calcStatus(p) === 'PENDENTE').length,
    VENCIDA:   pautasFiltradasPainel.filter(p => calcStatus(p) === 'VENCIDA').length,
    CONCLUIDA: pautasFiltradasPainel.filter(p => p.status === 'CONCLUIDA').length,
    CANCELADA: pautasFiltradasPainel.filter(p => p.status === 'CANCELADA').length,
  }

  // ─── Recorrências sem data de término ────────────────────────────────────
  // Uma recorrência Diária/Semanal ainda ativa, sem limite de execuções nem
  // data fim, gera a próxima pauta pra sempre — sem avisar ninguém. Olha só
  // as pautas RAIZ (recorrencia_origem_id null): é lá que a configuração
  // real mora — pautas filhas geradas por criarProximaRecorrencia() não
  // recebem esses campos no payload, então não dá pra confiar neles ali.
  // Usa a lista completa de pautas (não a filtrada por período/regional),
  // já que o objetivo é justamente achar o que ficou escondido fora do
  // filtro corrente.
  const semPrazo = useMemo(() => {
    const raizes = pautas.filter(p =>
      !p.recorrencia_origem_id &&
      p.recorrencia !== 'UNICA' &&
      p.recorrencia_ativa !== false &&
      !p.recorrencia_max_execucoes &&
      !p.recorrencia_fim_data
    )
    const raizesPorId = new Map(raizes.map(r => [r.id, r]))
    const maisRecentePorOrigem = new Map()
    for (const p of pautas) {
      const origem = p.recorrencia_origem_id || p.id
      if (!raizesPorId.has(origem)) continue
      const atual = maisRecentePorOrigem.get(origem)
      if (!atual || dataGeracaoPautaMs(p) > dataGeracaoPautaMs(atual)) maisRecentePorOrigem.set(origem, p)
    }
    return {
      raizesPorId,
      pautasRecentes: [...maisRecentePorOrigem.values()].sort((a, b) => dataGeracaoPautaMs(b) - dataGeracaoPautaMs(a)),
    }
  }, [pautas])

  const pautasExibidas = verSoSemPrazo ? semPrazo.pautasRecentes : pautasExibidasNormais

  const whatsappVencidas = () => {
    const vencidas = pautasFiltradasPainel.filter(p => calcStatus(p) === 'VENCIDA')
    if (vencidas.length === 0) { alert('Não há pautas vencidas!'); return }
    const linhas = vencidas.map(p =>
      `▪️ ${p.prefixo} | Supervisor de Campo: ${p.fiscal_login} | Data: ${p.data_prevista}${p.os ? ` | OS: ${p.os}` : ''}${p.uc ? ` | UC: ${p.uc}` : ''}${p.motivo_auditoria ? ` | Motivo: ${p.motivo_auditoria}` : ''}`
    ).join('\n')
    const msg = encodeURIComponent(
      `🚨 *PAUTAS DE FISCALIZAÇÃO VENCIDAS*\n\n${linhas}\n\nFavor regularizar!`
    )
    window.open(`https://wa.me/?text=${msg}`, '_blank')
  }

  const LIMITE_DIAS_NCS = 90

  const baixarRelatorioNCs = async () => {
    setBaixandoNcs(true)
    try {
      const { ini, fim } = filtros.getDatasQuery()
      if (!ini || !fim) {
        alert(`⚠️ Selecione um período válido no filtro (início e fim) com no máximo ${LIMITE_DIAS_NCS} dias.`)
        return
      }
      const diffDias = Math.ceil((new Date(fim) - new Date(ini)) / (1000 * 60 * 60 * 24)) + 1
      if (diffDias > LIMITE_DIAS_NCS) {
        alert(
          `⚠️ Período de ${diffDias} dias é grande demais.\n\n` +
          `Limite máximo: ${LIMITE_DIAS_NCS} dias (3 meses).\n\n` +
          `Reduza o período no filtro e tente novamente.`
        )
        return
      }
  
      const prefixosBase = filtros.prefixosPermitidos
        ? new Set(filtros.prefixosPermitidos)
        : null
      const filtroHierarquicoAtivo =
        filtros.selRegional.length > 0 ||
        filtros.selSupOp.length    > 0 ||
        filtros.selSupCampo.length > 0 ||
        filtros.selPrefixos.length > 0
      let prefixosPermitidos = prefixosBase ? [...prefixosBase] : null
  
      if (filtroHierarquicoAtivo) {
        prefixosPermitidos = Object.entries(filtros.mapPrefixo)
          .filter(([pref, info]) => {
            if (prefixosBase && !prefixosBase.has(pref)) return false
            if (filtros.selRegional.length > 0 && !filtros.selRegional.includes(info.regional)) return false
            if (filtros.selPrefixos.length > 0 && !filtros.selPrefixos.includes(pref)) return false
            if (filtros.selSupOp.length    > 0 && !filtros.selSupOp.includes(info.op)) return false
            if (filtros.selSupCampo.length > 0 && !filtros.selSupCampo.includes(info.campo)) return false
            return true
          })
          .map(([pref]) => pref)
      }
  
      if (prefixosPermitidos !== null && prefixosPermitidos.length === 0) {
        alert('Nenhum prefixo bate com os filtros selecionados.')
        return
      }
  
      let qP = supabase.from('pautas').select('*')
        .gte('data_prevista', ini)
        .lte('data_prevista', fim)
      if (prefixosPermitidos !== null) qP = qP.in('prefixo', prefixosPermitidos)
      const { data: pautasRel, error: pErr } = await qP
      if (pErr) throw pErr
      if (!pautasRel || pautasRel.length === 0) {
        alert('Nenhuma pauta encontrada no período/filtros selecionados.')
        return
      }
  
      const auditoriaIds = [...new Set((pautasRel || []).map(p => p.auditoria_id).filter(Boolean))]
      let auditorias = []
      if (auditoriaIds.length > 0) {
        const { data, error } = await supabase
          .from('auditorias')
          .select('*')
          .in('id', auditoriaIds)
        if (error) throw error
        auditorias = data || []
      }
      const mapAuditorias = {}
      auditorias.forEach(a => { mapAuditorias[a.id] = a })
  
      let ncs = []
      if (auditoriaIds.length > 0) {
        const { data, error } = await supabase
          .from('auditorias_nao_conformes')
          .select('*')
          .in('auditoria_id', auditoriaIds)
        if (error) throw error
        ncs = data || []
      }
      const ncsPorAuditoria = {}
      ncs.forEach(nc => {
        if (!ncsPorAuditoria[nc.auditoria_id]) ncsPorAuditoria[nc.auditoria_id] = []
        ncsPorAuditoria[nc.auditoria_id].push(nc)
      })
  
      const linhas = pautasRel.flatMap(p => {
        const a = p.auditoria_id ? (mapAuditorias[p.auditoria_id] || {}) : {}
        const numeroAS = numeroASDaPauta(p) || a.numero_as || ''
        const listaNcs = a.id ? (ncsPorAuditoria[a.id] || []) : []
        const registros = listaNcs.length > 0 ? listaNcs : [null]
        const geracaoOrigem = p.data_geracao
          ? `${p.data_geracao}T${p.hora_geracao || '00:00:00'}`
          : p.created_at || p.criado_em
        const execucaoOrigem = (p.data_execucao || a.data_execucao)
          ? `${p.data_execucao || a.data_execucao}T${p.hora_execucao || a.hora_execucao || a.hora_auditoria || '00:00:00'}`
          : a.created_at || a.criado_em
        const geracao = separarDataHora(geracaoOrigem)
        const execucao = separarDataHora(execucaoOrigem)
        const dataExecucao = p.data_execucao || a.data_execucao || a.data_auditoria || execucao.data
        const horaExecucao = p.hora_execucao || a.hora_execucao || a.hora_auditoria || execucao.hora
        return registros.map(nc => ({
          pauta_id:                   p.id || '',
          'No. AS':                   numeroAS,
          usuario_criacao:            p.usuario_criacao || p.usuario_criador || p.criado_por || p.created_by || p.usuario_registro || '',
          data_geracao:               p.data_geracao || geracao.data,
          hora_geracao:               p.hora_geracao || geracao.hora,
          auditoria_id:               p.auditoria_id || a.id || '',
          fiscal:                     a.fiscal || p.fiscal_login || '',
          matricula:                  a.matricula || '',
          prefixo:                    p.prefixo || a.prefixo || '',
          os:                         p.os || a.os || '',
          uc:                         p.uc || a.uc || '',
          data_prevista:              p.data_prevista || a.data_prevista || '',
          data_execucao:              dataExecucao,
          hora_execucao:              horaExecucao,
          tipo_servico:               p.tipo_servico || a.tipo_servico || '',
          produtivo:                  typeof a.produtivo === 'boolean' ? (a.produtivo ? 'PRODUTIVO' : 'IMPRODUTIVO') : '',
          status:                     p.status || '',
          Status_Conclusao_Pauta:     statusConclusaoPauta(p, a),
          feedback:                   a.feedback || '',
          observacao_pauta:           p.observacao || '',
          observacao_auditoria:       a.observacao || a.observacoes || '',
          nome_eletricista:           p.nome_eletricista || a.nome_eletricista || '',
          nome_eletricista2:          p.nome_eletricista2 || a.nome_eletricista2 || '',
          tipo_auditoria:             p.tipo_auditoria || a.tipo_auditoria || '',
          qtde_cabos_os:              p.qtde_cabos_os ?? a.qtde_cabos_os ?? '',
          qtde_cabos_em_campo:        a.qtde_cabos_em_campo ?? p.qtde_cabos_em_campo ?? '',
          reaberta:                   a.reaberta ? 'SIM' : (a.id ? 'NAO' : ''),
          motivo_auditoria:           p.motivo_auditoria || a.motivo_auditoria || '',
          avaliacao_motivo_auditoria: a.avaliacao_motivo_auditoria || p.avaliacao_motivo_auditoria || nc?.avaliacao_motivo_auditoria || '',
          item_id:                    nc?.item_id || '',
          item_nao_conforme:          nc?.item_texto || '',
          status_tratamento:          nc?.status_tratamento || '',
          tratamento_observacao:      nc?.tratamento_observacao || '',
          tratado_por:                nc?.tratado_por || '',
          tratado_em:                 nc?.tratado_em ? new Date(nc.tratado_em).toLocaleString('pt-BR') : '',
          eletricista_cientificado:   [nc?.tratamento_assinatura_nome, nc?.tratamento_assinatura2_nome].filter(Boolean).join(' e '),
        }))
      })
  
      linhas.sort((x, y) => {
        if (x.data_prevista !== y.data_prevista) return y.data_prevista.localeCompare(x.data_prevista)
        if ((x.prefixo || '') !== (y.prefixo || '')) return (x.prefixo || '').localeCompare(y.prefixo || '')
        return String(x.pauta_id || '').localeCompare(String(y.pauta_id || ''))
      })
      const colNames = [
        'pauta_id',
        'No. AS',
        'usuario_criacao',
        'data_geracao',
        'hora_geracao',
        'auditoria_id',
        'fiscal',
        'matricula',
        'prefixo',
        'os',
        'uc',
        'data_prevista',
        'data_execucao',
        'hora_execucao',
        'tipo_servico',
        'produtivo',
        'status',
        'Status_Conclusao_Pauta',
        'feedback',
        'observacao_pauta',
        'observacao_auditoria',
        'nome_eletricista',
        'nome_eletricista2',
        'tipo_auditoria',
        'qtde_cabos_os',
        'qtde_cabos_em_campo',
        'reaberta',
        'motivo_auditoria',
        'avaliacao_motivo_auditoria',
        'item_id',
        'item_nao_conforme',
        'status_tratamento',
        'tratamento_observacao',
        'tratado_por',
        'tratado_em',
        'eletricista_cientificado',
      ]
      const ws = XLSX.utils.json_to_sheet(linhas, { header: colNames })
      ws['!cols'] = colNames.map(col => {
        const maxLen = Math.max(col.length, ...linhas.map(r => String(r[col] ?? '').length))
        return { wch: Math.min(maxLen + 2, 60) }
      })
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, ws, 'Acompanhamento Pautas')
      const hoje = new Date().toISOString().split('T')[0]
      XLSX.writeFile(wb, `acompanhamento_pautas_${ini}_a_${fim}_gerado_${hoje}.xlsx`)
      const pautasComAuditoria = pautasRel.filter(p => p.auditoria_id).length
      alert(
        `✅ Relatório gerado: ${linhas.length} linha(s), ${pautasRel.length} pauta(s), ` +
        `${pautasComAuditoria} concluída(s) vinculada(s) e ${ncs.length} não conformidade(s).`
      )
    } catch (e) {
      alert('❌ Erro ao gerar relatório: ' + e.message)
    } finally {
      setBaixandoNcs(false)
    }
  }

  const enriquecerComEletricistas = async (pautas) => {
    const matriculas = [...new Set(
      pautas.flatMap(p => [p.matricula_eletricista1, p.matricula_eletricista2])
        .filter(m => m && m.length > 0)
    )]
    if (matriculas.length === 0) return pautas
    const { data: eletricistas, error } = await supabase
      .from('estrutura_equipes')
      .select('matricula, colaborador')
      .in('matricula', matriculas)
    if (error) { console.warn('⚠️ Erro ao buscar eletricistas:', error.message); return pautas }
    const mapNomes = {}
    ;(eletricistas || []).forEach(e => {
      if (!mapNomes[String(e.matricula)]) mapNomes[String(e.matricula)] = (e.colaborador || '').trim().toUpperCase()
    })
    return pautas.map(p => {
      const nome1 = p.matricula_eletricista1 ? mapNomes[p.matricula_eletricista1] : ''
      const nome2 = p.matricula_eletricista2 ? mapNomes[p.matricula_eletricista2] : ''
      return {
        ...p,
        matricula_eletricista1: nome1 ? p.matricula_eletricista1 : '',
        matricula_eletricista2: nome2 ? p.matricula_eletricista2 : '',
        nome_eletricista:       nome1 || '',
        nome_eletricista2:      nome2 || '',
      }
    })
  }

  // Preenche cidade/bairro/endereco a partir de latitude/longitude nas linhas do CSV
  // que vierem so com coordenadas (mesma logica do preenchimento automatico do
  // formulario manual, via Nominatim/OpenStreetMap). Respeita o limite de 1
  // consulta por segundo do Nominatim aguardando entre as chamadas.
  const enriquecerComEndereco = async (pautas) => {
    const resultado = []
    for (const p of pautas) {
      const precisaGeocodificar = !p.cidade && p.latitude !== null && p.longitude !== null
      if (!precisaGeocodificar) { resultado.push(p); continue }
      try {
        const endereco = await buscarEnderecoPorCoordenadas(p.latitude, p.longitude)
        resultado.push(endereco ? {
          ...p,
          cidade: endereco.cidade || p.cidade,
          bairro: endereco.bairro || p.bairro,
          endereco_referencia: endereco.endereco_referencia || p.endereco_referencia,
        } : p)
      } catch {
        resultado.push(p)
      }
      await new Promise(r => setTimeout(r, 1100))
    }
    return resultado
  }

  const lerArquivo = (file) => {
    setCsvStatus(''); setCsvPreview([])
    const ext = file.name.split('.').pop().toLowerCase()
    if (ext === 'xlsx' || ext === 'xls') {
      const reader = new FileReader()
      reader.onload = e => {
        try {
          const wb    = XLSX.read(e.target.result, { type: 'array' })
          const ws    = wb.Sheets[wb.SheetNames[0]]
          const dados = XLSX.utils.sheet_to_json(ws, { defval: '' })
          if (dados.length === 0) { setCsvStatus('❌ Planilha vazia.'); return }
          const cols = Object.keys(dados[0])
          const linhas = [cols.join(';'), ...dados.map(row => cols.map(c => String(row[c] ?? '')).join(';'))]
          setCsvTexto(linhas.join('\n'))
          const preview = dados.slice(0, 3).map(r => normalizarPauta(
            Object.fromEntries(Object.entries(r).map(([k, v]) => [
              k.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '_'), v
            ])),
            motivosAuditoria
          ))
          setCsvPreview(preview)
          setCsvStatus(`✅ Arquivo lido: ${dados.length} linha(s) encontrada(s). Clique em Importar para salvar.`)
        } catch (err) { setCsvStatus('❌ Erro ao ler Excel: ' + err.message) }
      }
      reader.readAsArrayBuffer(file)
    } else {
      const reader = new FileReader()
      reader.onload = e => {
        const buffer = e.target.result
        let texto, encoding
        try { texto = new TextDecoder('utf-8', { fatal: true }).decode(buffer); encoding = 'UTF-8' }
        catch { texto = new TextDecoder('windows-1252').decode(buffer); encoding = 'Windows-1252' }
        setCsvTexto(texto)
        const objs = parseCsvLinhas(texto)
        if (objs.length === 0) { setCsvStatus('❌ Nenhuma linha encontrada.'); return }
        setCsvPreview(objs.slice(0, 3).map(o => normalizarPauta(o, motivosAuditoria)))
        setCsvStatus(`✅ Arquivo lido (${encoding}): ${objs.length} linha(s). Clique em Importar para salvar.`)
      }
      reader.readAsArrayBuffer(file)
    }
  }

  const onFileChange = e => { const file = e.target.files?.[0]; if (file) lerArquivo(file); e.target.value = '' }

  const importarCsv = async () => {
    if (!podeImportar) { setCsvStatus('Seu perfil nao possui permissao para importar pautas.'); return }
    if (!csvTexto.trim()) { setCsvStatus('❌ Nenhum dado para importar.'); return }
    setCsvStatus('importando')
    try {
      const objs = parseCsvLinhas(csvTexto)
      let pautasNovas = objs.map(o => normalizarPauta(o, motivosAuditoria)).filter(p => p.prefixo && p.fiscal_login)
      if (pautasNovas.length === 0) {
        setCsvStatus('❌ Nenhuma linha válida. Verifique se prefixo e fiscal_login estão preenchidos.')
        return
      }
      pautasNovas = await enriquecerComEletricistas(pautasNovas)
      const faltandoCidade = pautasNovas.filter(p => !p.cidade && p.latitude !== null && p.longitude !== null).length
      if (faltandoCidade > 0) setCsvStatus(`Buscando cidade pelas coordenadas (${faltandoCidade} linha(s))...`)
      pautasNovas = await enriquecerComEndereco(pautasNovas)
      for (const p of pautasNovas) await criarPauta({ ...p, ...dadosCriacaoPauta() })
      const comEletricistas = pautasNovas.filter(p => p.nome_eletricista || p.nome_eletricista2).length
      setCsvStatus(`✅ ${pautasNovas.length} pauta(s) importada(s)!${comEletricistas > 0 ? ` ${comEletricistas} com eletricistas.` : ''}`)
      setStatusTab('PENDENTE')
      await carregar()
      setTimeout(() => { setCsvModal(false); setCsvTexto(''); setCsvStatus(''); setCsvPreview([]) }, 2500)
    } catch (e) { setCsvStatus('❌ Erro: ' + e.message) }
  }

  const fecharCsvModal = () => { setCsvModal(false); setCsvTexto(''); setCsvStatus(''); setCsvPreview([]) }

  if (mostrarMotivos) {
    return <MotivosAuditoria onVoltar={() => { setMostrarMotivos(false); carregarMotivosAuditoria() }} />
  }

  return (
    <div style={{ minHeight: '100vh', background: '#f0f4f8' }}>

      {/* Header */}
      <div style={{ background: '#d97706', padding: 'calc(18px + env(safe-area-inset-top)) 20px 18px', color: '#fff' }}>
        <div style={{ maxWidth: 900, margin: '0 auto' }}>
          <button onClick={onVoltar} style={{
            background: 'rgba(255,255,255,0.2)', border: 'none', color: '#fff',
            padding: '10px 16px', borderRadius: 8, fontSize: 13, cursor: 'pointer', marginBottom: 14,
          }}>← Voltar para Home</button>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h1 style={{ fontSize: 20, fontWeight: 800 }}>📋 Pauta de Fiscalização</h1>
              <p style={{ fontSize: 12, opacity: 0.8, marginTop: 3 }}>
                Equipes obrigatórias para fiscalização
                {filtros.temSegregacao && (
                  <span style={{
                    marginLeft: 8, padding: '2px 8px', borderRadius: 10,
                    background: 'rgba(255,255,255,0.2)', fontSize: 10, fontWeight: 700,
                  }}>
                    🔒 Sua estrutura ({filtros.prefixosPermitidos?.length || 0} prefixos)
                  </span>
                )}
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {['PENDENTE','VENCIDA','CONCLUIDA'].map(s => (
                <div key={s} style={{ background: 'rgba(255,255,255,0.15)', borderRadius: 10, padding: '6px 10px', textAlign: 'center', minWidth: 50 }}>
                  <div style={{ fontSize: 16, fontWeight: 800 }}>{counts[s]}</div>
                  <div style={{ fontSize: 9, opacity: 0.8 }}>{s}</div>
                </div>
              ))}
              {semPrazo.raizesPorId.size > 0 && (
                <button onClick={() => setVerSoSemPrazo(v => !v)} style={{
                  background: '#fff', border: `2px solid ${verSoSemPrazo ? '#b91c1c' : '#fecaca'}`, borderRadius: 10,
                  padding: '6px 10px', textAlign: 'center', minWidth: 60, cursor: 'pointer',
                }}>
                  <div style={{ fontSize: 16, fontWeight: 800, color: '#b91c1c' }}>{semPrazo.raizesPorId.size}</div>
                  <div style={{ fontSize: 8.5, fontWeight: 700, color: '#b91c1c' }}>♾️ SEM PRAZO</div>
                </button>
              )}
            </div>
          </div>
          {podeCadastrarMotivos && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
              <button onClick={() => setMostrarMotivos(true)} style={{
                border: '1px solid rgba(255,255,255,0.4)', background: 'rgba(255,255,255,0.12)', color: '#fff',
                padding: '6px 12px', borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: 'pointer',
              }}>⚙️ Motivos</button>
            </div>
          )}
        </div>
      </div>

      <div style={{ maxWidth: 900, margin: '0 auto', padding: '16px 16px 80px' }}>

        {semPrazo.raizesPorId.size > 0 && (
          <div onClick={() => setVerSoSemPrazo(v => !v)} style={{
            display: 'flex', alignItems: 'center', gap: 10, background: '#fef2f2', border: '1.5px solid #fca5a5',
            borderRadius: 12, padding: '11px 13px', marginBottom: 16, cursor: 'pointer',
          }}>
            <span style={{ fontSize: 22, flexShrink: 0 }}>⚠️</span>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 800, color: '#b91c1c' }}>
                {semPrazo.raizesPorId.size} recorrência{semPrazo.raizesPorId.size === 1 ? '' : 's'} sem data de término
              </div>
              <div style={{ fontSize: 11.5, color: '#991b1b', marginTop: 2, lineHeight: 1.4 }}>
                {verSoSemPrazo ? 'Mostrando só essas. Toque pra voltar à lista normal.' : 'Vão continuar gerando a próxima automaticamente pra sempre. Toque pra revisar.'}
              </div>
            </div>
            <span style={{ fontSize: 16, color: '#b91c1c', fontWeight: 800, flexShrink: 0 }}>{verSoSemPrazo ? '✕' : '›'}</span>
          </div>
        )}

        <PainelFiltros
          filtros={filtros}
          titulo="🔍 Filtros das Pautas"
          badge="período por data prevista"
          extras={
            <div>
              <label style={LABEL_STYLE}>No. AS</label>
              <input
                value={numeroASFiltro}
                onChange={e => setNumeroASFiltro(e.target.value.toUpperCase())}
                placeholder="AS-..."
                style={INPUT_STYLE}
              />
            </div>
          }
        />

        <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
          {podeCriar && <button onClick={abrirNovo} style={{
            background: '#d97706', color: '#fff', border: 'none',
            padding: '10px 16px', borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: 'pointer',
          }}>+ Nova Pauta</button>}
          {podeImportar && <button onClick={() => setCsvModal(true)} style={{
            background: '#0f766e', color: '#fff', border: 'none',
            padding: '10px 16px', borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: 'pointer',
          }}>📥 Importar CSV</button>
          }
          <button onClick={baixarRelatorioNCs} disabled={baixandoNcs} style={{
            background: baixandoNcs ? '#94a3b8' : '#dc2626', color: '#fff', border: 'none',
            padding: '10px 16px', borderRadius: 10, fontSize: 13, fontWeight: 700,
            cursor: baixandoNcs ? 'not-allowed' : 'pointer',
          }}>{baixandoNcs ? '⏳ Gerando...' : '📊 Relatório de NCs (Excel)'}</button>
          {counts.VENCIDA > 0 && (
            <button onClick={whatsappVencidas} style={{
              background: '#25d366', color: '#fff', border: 'none',
              padding: '10px 16px', borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: 'pointer',
            }}>📲 WhatsApp Vencidas ({counts.VENCIDA})</button>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, marginBottom: 16, overflowX: 'auto', paddingBottom: 4 }}>
          {['TODOS','PENDENTE','VENCIDA','CONCLUIDA','CANCELADA'].map(f => (
            <button key={f} onClick={() => setStatusTab(f)} style={{
              padding: '6px 14px', borderRadius: 20, border: 'none', cursor: 'pointer',
              fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap',
              background: statusTab === f ? '#d97706' : '#e2e8f0',
              color: statusTab === f ? '#fff' : '#374151',
            }}>{f}</button>
          ))}
        </div>

        {loading ? (
          <CarregandoHexagono />
        ) : pautasExibidas.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 40, color: '#94a3b8' }}>
            <div style={{ fontSize: 40, marginBottom: 10 }}>📋</div>
            <p>Nenhuma pauta encontrada para os filtros selecionados</p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {pautasExibidas.map(p => {
              const s  = calcStatus(p)
              const sc = statusCor(s)
              return (
                <div key={p.id} style={{
                  background: '#fff', borderRadius: 14,
                  border: `1.5px solid ${s === 'VENCIDA' ? '#fca5a5' : s === 'CONCLUIDA' ? '#86efac' : '#e2e8f0'}`,
                  padding: '14px 16px', opacity: p.status === 'CANCELADA' ? 0.6 : 1,
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                        <span style={{ fontSize: 15, fontWeight: 800, color: '#1e293b' }}>{p.prefixo}</span>
                        <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: sc.bg, color: sc.color }}>{sc.label}</span>
                        {p.nc_status === 'PENDENTE' && <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: '#fef3c7', color: '#c2410c' }}>🟠 NC Pendente</span>}
                        {p.nc_status === 'TRATADA'  && <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: '#dcfce7', color: '#15803d' }}>🟢 NC Tratada</span>}
                        <span style={{ fontSize: 10, background: '#f1f5f9', color: '#64748b', padding: '2px 8px', borderRadius: 20 }}>🔁 {RECORRENCIA_LABEL[p.recorrencia]}</span>
                        {semPrazo.raizesPorId.has(p.recorrencia_origem_id || p.id) && (
                          <span style={{ fontSize: 10, fontWeight: 800, background: '#fee2e2', color: '#b91c1c', padding: '2px 8px', borderRadius: 20, display: 'inline-flex', alignItems: 'center', gap: 4 }}>♾️ Sem data de término</span>
                        )}
                      </div>
                      {p.numero_as && (
                        <div style={{ fontSize: 12, color: '#475569', fontWeight: 600, lineHeight: 1.6, marginBottom: 2 }}>
                          NO. AS: {textoPadrao(p.numero_as)}
                        </div>
                      )}
                      {prioridadePauta(p) && (
                        <div style={{ fontSize: 12, color: '#475569', fontWeight: 700, lineHeight: 1.6, marginBottom: 2 }}>
                          PRIORIDADE: {prioridadePauta(p)}
                        </div>
                      )}
                      <div style={{ fontSize: 12, color: '#64748b', lineHeight: 1.6 }}>
                        <span>👤 {p.fiscal_login}</span>
                        <span style={{ margin: '0 8px' }}>·</span>
                        <span>📅 {p.data_prevista}</span>
                        <span style={{ margin: '0 8px' }}>·</span>
                        <span>🔧 {p.tipo_servico} — {p.tipo_auditoria === 'DESEMPENHO' ? 'Desempenho' : 'Pós Serviço'}</span>
                      </div>
                      {semPrazo.raizesPorId.has(p.recorrencia_origem_id || p.id) && (() => {
                        const raiz = semPrazo.raizesPorId.get(p.recorrencia_origem_id || p.id)
                        const execucoes = raiz.recorrencia_execucoes_geradas || 1
                        return (
                          <div style={{ fontSize: 11.5, color: '#b91c1c', lineHeight: 1.5, marginTop: 4 }}>
                            Gerada automaticamente há {execucoes} execuç{execucoes === 1 ? 'ão' : 'ões'}, desde {raiz.data_prevista} — sem limite nem data fim configurados
                          </div>
                        )
                      })()}
                      {(p.os || p.uc) && (
                        <div style={{ fontSize: 12, color: '#64748b', lineHeight: 1.6, marginTop: 2 }}>
                          {p.os && <span>📄 OS: <strong>{p.os}</strong></span>}
                          {p.os && p.uc && <span style={{ margin: '0 8px' }}>·</span>}
                          {p.uc && <span>🏠 UC: <strong>{p.uc}</strong></span>}
                        </div>
                      )}
                      {(p.data_os || p.cidade || p.bairro || p.endereco_referencia || temCoordenadasPauta(p)) && (
                        <div style={{ fontSize: 12, color: '#475569', lineHeight: 1.6, marginTop: 4 }}>
                          {p.data_os && <div>DATA DA OS: <strong>{p.data_os}</strong></div>}
                          {(p.cidade || p.bairro) && <div>CIDADE/BAIRRO: {localPauta(p)}</div>}
                          {p.endereco_referencia && <div>ENDERECO: {textoPadrao(p.endereco_referencia)}</div>}
                          {temCoordenadasPauta(p) && (
                            <a href={linkRotaPauta(p)} target="_blank" rel="noreferrer" style={{ color: '#2563eb', fontWeight: 800, textDecoration: 'none' }}>
                              Abrir rota
                            </a>
                          )}
                        </div>
                      )}
                      {(p.nome_eletricista || p.nome_eletricista2) && (
                        <div style={{ fontSize: 12, color: '#0c4a6e', lineHeight: 1.6, marginTop: 2, fontWeight: 600 }}>
                          👷 {[p.nome_eletricista, p.nome_eletricista2].filter(Boolean).join(' | ')}
                        </div>
                      )}
                      {p.motivo_auditoria && (
                        <div style={{ marginTop: 8, display: 'inline-block', background: '#fff7ed', border: '1px solid #fed7aa', color: '#c2410c', fontWeight: 700, fontSize: 12, padding: '4px 10px', borderRadius: 6 }}>
                          🎯 Motivo: {p.motivo_auditoria}
                        </div>
                      )}
                      {p.qtde_cabos_os && (
                        <div style={{ marginTop: 6, fontSize: 12, color: '#92400e', fontWeight: 700 }}>
                          Cabos OS: {p.qtde_cabos_os}m
                        </div>
                      )}
                      {p.observacao && (
                        <div style={{ marginTop: 6, background: '#f0f9ff', border: '1px solid #bae6fd', padding: '8px 12px', borderRadius: 8, lineHeight: 1.5 }}>
                          <span style={{ fontSize: 10, fontWeight: 700, color: '#0369a1', textTransform: 'uppercase', letterSpacing: 0.5 }}>💬 Observação:</span>
                          <p style={{ fontSize: 12, color: '#0c4a6e', margin: '3px 0 0', wordBreak: 'break-word' }}>{p.observacao}</p>
                        </div>
                      )}
                    </div>
                    {p.status === 'PENDENTE' && (podeEditarReprogramar || podeCancelar) && (
                      <div style={{ display: 'flex', gap: 6, marginLeft: 10 }}>
                        {podeEditarReprogramar && (
                          <button onClick={() => abrirEditar(p)} style={{ width: 32, height: 32, borderRadius: 8, border: 'none', background: '#fef3c7', color: '#92400e', cursor: 'pointer', fontSize: 14 }}>✏️</button>
                        )}
                        {podeCancelar && p.recorrencia !== 'UNICA' && (
                          <button onClick={() => pararRecorrencia(p)} title="Parar Recorrência" style={{ width: 32, height: 32, borderRadius: 8, border: 'none', background: '#fef3c7', color: '#b45309', cursor: 'pointer', fontSize: 14 }}>🛑</button>
                        )}
                        {podeCancelar && (
                          <button onClick={() => cancelar(p)} style={{ width: 32, height: 32, borderRadius: 8, border: 'none', background: '#fee2e2', color: '#dc2626', cursor: 'pointer', fontSize: 14 }}>✕</button>
                        )}
                      </div>
                    )}
                    {(p.status === 'CONCLUIDA' || p.status === 'CANCELADA') && podeExcluir && (
                      <button onClick={() => excluir(p)} style={{ width: 32, height: 32, borderRadius: 8, border: 'none', marginLeft: 10, background: '#f1f5f9', color: '#7c3aed', cursor: 'pointer', fontSize: 14 }}>🗑️</button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* ── Modal manual ── */}
      {modal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: '#fff', borderRadius: '20px 20px 0 0', padding: '24px 20px 40px', width: '100%', maxWidth: 480, maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 20 }}>
              <h3 style={{ fontSize: 17, fontWeight: 700 }}>{editando ? '✏️ Editar Pauta' : '+ Nova Pauta'}</h3>
              <button onClick={fechar} style={{ background: 'none', border: 'none', fontSize: 22, cursor: 'pointer', color: '#64748b' }}>×</button>
            </div>

            {/* ── Prefixo com validação online/offline ── */}
            <PrefixoInputValidado
              value={formData.prefixo}
              onChange={v => upd('prefixo', v)}
              onValidChange={setPrefixoValido}
            />

            <div className="form-group">
              <label className="form-label">Supervisor de Campo Responsável *</label>
              <SearchSelect
                opcoes={fiscais.map(f => ({ value: f.login, label: `${f.nome} (${f.login})` }))}
                valor={formData.fiscal_login}
                onSelecionar={v => upd('fiscal_login', v)}
                placeholder="Selecione o supervisor de campo..."
              />
            </div>

            <div className="form-group">
              <label className="form-label">Data Prevista *</label>
              <input className="form-input" type="date" value={formData.data_prevista} onChange={e => upd('data_prevista', e.target.value)} />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div className="form-group">
                <label className="form-label">Prioridade de Execucao</label>
                <input className="form-input" value={formData.prioridade_execucao ?? ''} onChange={e => upd('prioridade_execucao', e.target.value.replace(/\D/g, ''))} placeholder="Ex: 1" inputMode="numeric" />
              </div>
              <div className="form-group">
                <label className="form-label">Data da OS</label>
                <input className="form-input" type="date" value={formData.data_os || ''} onChange={e => upd('data_os', e.target.value)} />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div className="form-group">
                <label className="form-label">Nº da OS</label>
                <input className="form-input" value={formData.os} onChange={e => upd('os', e.target.value)} placeholder="Ordem de Serviço" />
              </div>
              <div className="form-group">
                <label className="form-label">Nº da UC</label>
                <input className="form-input" value={formData.uc} onChange={e => upd('uc', e.target.value)} placeholder="Unidade Consumidora" />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div className="form-group">
                <label className="form-label">Tipo de Serviço</label>
                <select className="form-input" value={formData.tipo_servico} onChange={e => upd('tipo_servico', e.target.value)}>
                  {TIPOS_SERVICO.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Tipo de Auditoria</label>
                <select className="form-input" value={formData.tipo_auditoria} onChange={e => upd('tipo_auditoria', e.target.value)}>
                  <option value="DESEMPENHO">Desempenho Op.</option>
                  <option value="POS_SERVICO">Pós Serviço</option>
                </select>
              </div>
            </div>

            <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '12px 14px', marginBottom: 14 }}>
              <p style={{ fontSize: 11, fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 10 }}>
                Localizacao da OS (opcional)
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="form-group">
                  <label className="form-label">Latitude</label>
                  <input className="form-input" value={formData.latitude ?? ''} onChange={e => upd('latitude', normalizarDecimalAssinadoTexto(e.target.value))} placeholder="Ex: -5.08947" inputMode="decimal" />
                </div>
                <div className="form-group">
                  <label className="form-label">Longitude</label>
                  <input className="form-input" value={formData.longitude ?? ''} onChange={e => upd('longitude', normalizarDecimalAssinadoTexto(e.target.value))} placeholder="Ex: -42.73958" inputMode="decimal" />
                </div>
              </div>
              {geoStatus && (
                <div style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: geoStatus === 'ok' ? '#15803d' : geoStatus === 'erro' ? '#b91c1c' : '#475569',
                  background: geoStatus === 'ok' ? '#dcfce7' : geoStatus === 'erro' ? '#fee2e2' : '#f1f5f9',
                  border: `1px solid ${geoStatus === 'ok' ? '#86efac' : geoStatus === 'erro' ? '#fecaca' : '#cbd5e1'}`,
                  borderRadius: 8,
                  padding: '7px 10px',
                  marginBottom: 10,
                }}>
                  {geoStatus === 'consultando' && 'Consultando endereco pelas coordenadas...'}
                  {geoStatus === 'ok' && 'Endereco preenchido automaticamente pelas coordenadas.'}
                  {geoStatus === 'erro' && 'Nao foi possivel calcular o endereco. Preencha cidade, bairro e endereco manualmente.'}
                </div>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="form-group">
                  <label className="form-label">Cidade</label>
                  <input className="form-input" value={formData.cidade || ''} onChange={e => upd('cidade', e.target.value.toUpperCase())} placeholder="Ex: TERESINA" />
                </div>
                <div className="form-group">
                  <label className="form-label">Bairro</label>
                  <input className="form-input" value={formData.bairro || ''} onChange={e => upd('bairro', e.target.value.toUpperCase())} placeholder="Ex: CENTRO" />
                </div>
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Endereco / Referencia</label>
                <input className="form-input" value={formData.endereco_referencia || ''} onChange={e => upd('endereco_referencia', e.target.value)} placeholder="Rua, numero, ponto de referencia..." />
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">Recorrência</label>
              <select className="form-input" value={formData.recorrencia} onChange={e => upd('recorrencia', e.target.value)}>
                {RECORRENCIAS.map(r => <option key={r} value={r}>{RECORRENCIA_LABEL[r]}</option>)}
              </select>
            </div>

            {!editando && formData.recorrencia !== 'UNICA' && (
              <div className="form-group">
                <label className="form-label">Repetir até...</label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <input className="form-input" type="number" min="1" placeholder="Nº de execuções (ex: 3)"
                    value={formData.recorrencia_max_execucoes}
                    onChange={e => upd('recorrencia_max_execucoes', e.target.value.replace(/\D/g, ''))} />
                  <input className="form-input" type="date" placeholder="Ou uma data final"
                    value={formData.recorrencia_fim_data}
                    onChange={e => upd('recorrencia_fim_data', e.target.value)} />
                </div>
                <p style={{ fontSize: 11, color: '#94a3b8', marginTop: 6 }}>
                  Deixe os dois em branco pra repetir sem limite — dá pra usar "🛑 Parar Recorrência" na pauta a
                  qualquer momento pra interromper. Se preencher os dois, para no que vier primeiro.
                </p>
                {!formData.recorrencia_max_execucoes && !formData.recorrencia_fim_data && (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', background: '#fffbeb', border: '1.5px solid #fde68a', borderRadius: 10, padding: '10px 12px', marginTop: 8 }}>
                    <span style={{ fontSize: 16 }}>⚠️</span>
                    <span style={{ fontSize: 11.5, color: '#92400e', lineHeight: 1.5 }}>
                      <strong>Sem limite nem data fim, essa recorrência roda pra sempre</strong> — toda vez que a
                      pauta atual for concluída, a próxima é criada automaticamente, sem parar sozinha. Você
                      pode interromper quando quiser pelo botão "🛑 Parar Recorrência" na lista.
                    </span>
                  </div>
                )}
              </div>
            )}

            <div className="form-group">
              <label className="form-label">🎯 Motivo da Auditoria</label>
              <select
                className="form-input"
                value={formData.motivo_auditoria}
                onChange={e => setFormData(f => ({
                  ...f,
                  motivo_auditoria: e.target.value,
                  qtde_cabos_os: e.target.value === MOTIVO_MATERIAL_APLICADO ? f.qtde_cabos_os : '',
                }))}
              >
                <option value="">— Sem motivo específico —</option>
                {motivosAuditoria.map(m => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>

            {formData.motivo_auditoria === MOTIVO_MATERIAL_APLICADO && (
              <div className="form-group">
                <label className="form-label">QTDE CABOS OS (Em metros)</label>
                <input
                  className="form-input"
                  value={formData.qtde_cabos_os ?? ''}
                  onChange={e => upd('qtde_cabos_os', normalizarDecimalTexto(e.target.value))}
                  placeholder="Ex: 22 ou 22.5"
                  inputMode="decimal"
                />
              </div>
            )}

            <div className="form-group">
              <label className="form-label">
                💬 Observação
                <span style={{ fontSize: 10, color: '#94a3b8', fontWeight: 500, marginLeft: 6 }}>
                  (acentos e caracteres especiais serão removidos)
                </span>
              </label>
              <textarea
                className="form-textarea"
                value={formData.observacao}
                onChange={e => upd('observacao', e.target.value)}
                placeholder="Texto livre — aparecerá para o supervisor de campo na hora da auditoria..."
                rows={3}
                style={{ resize: 'vertical', minHeight: 72, fontFamily: 'inherit' }}
              />
            </div>

            <div style={{ background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: 10, padding: '12px 14px', marginBottom: 14 }}>
              <p style={{ fontSize: 11, fontWeight: 700, color: '#0369a1', marginBottom: 8, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                👷 Eletricistas da Equipe (opcional)
              </p>
              <p style={{ fontSize: 11, color: '#475569', marginBottom: 10, lineHeight: 1.4 }}>
                Informe as matrículas. O sistema busca os nomes automaticamente em <strong>estrutura_equipes</strong>.
                Se a matrícula não existir, será ignorada.
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Matrícula 1</label>
                  <input className="form-input" value={formData.matricula_eletricista1}
                    onChange={e => upd('matricula_eletricista1', e.target.value.replace(/\D/g, ''))}
                    placeholder="Ex: 74894" inputMode="numeric" />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Matrícula 2</label>
                  <input className="form-input" value={formData.matricula_eletricista2}
                    onChange={e => upd('matricula_eletricista2', e.target.value.replace(/\D/g, ''))}
                    placeholder="Ex: 12345" inputMode="numeric" />
                </div>
              </div>
              {(formData.nome_eletricista || formData.nome_eletricista2) && (
                <div style={{ marginTop: 8, fontSize: 11, color: '#0c4a6e', fontWeight: 600 }}>
                  ✅ Vinculados: {[formData.nome_eletricista, formData.nome_eletricista2].filter(Boolean).join(' | ')}
                </div>
              )}
            </div>

            {erro && (
              <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: '10px 14px', fontSize: 13, color: '#b91c1c', marginBottom: 14 }}>
                ❌ {erro}
              </div>
            )}

            <button className="btn-primary" onClick={salvar} disabled={salvando} style={{ background: salvando ? '#64748b' : '#d97706' }}>
              {salvando ? '⏳ Salvando...' : '💾 Salvar Pauta'}
            </button>
          </div>
        </div>
      )}

      {/* ── Modal CSV ── */}
      {csvModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: '#fff', borderRadius: '20px 20px 0 0', padding: '24px 20px 40px', width: '100%', maxWidth: 480, maxHeight: '92vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 16 }}>
              <h3 style={{ fontSize: 17, fontWeight: 700 }}>📥 Importar Pautas</h3>
              <button onClick={fecharCsvModal} style={{ background: 'none', border: 'none', fontSize: 22, cursor: 'pointer', color: '#64748b' }}>×</button>
            </div>
            <div style={{ background: '#f0fdf4', border: '1px solid #86efac', borderRadius: 10, padding: '12px 14px', marginBottom: 16, fontSize: 12, color: '#15803d' }}>
              <strong>Colunas obrigatórias:</strong> prefixo · fiscal_login · data_prevista<br />
              <strong>Colunas opcionais:</strong> tipo_servico · tipo_auditoria · recorrencia · observacao · <strong>motivo_auditoria</strong> · <strong>qtde_cabos_os</strong> · os · uc · <strong>matricula_eletricista1</strong> · <strong>matricula_eletricista2</strong> · latitude · longitude · cidade · bairro · endereco_referencia · data_os · prioridade_execucao<br /><br />
              <strong>Motivos válidos:</strong> {motivosAuditoria.join(' | ') || '—'}<br /><br />
              <strong>Formatos aceitos:</strong> .xlsx · .xls · .csv (separador ; , ou Tab)<br />
              <strong>Data:</strong> DD/MM/AAAA ou AAAA-MM-DD<br />
              <strong>No. AS:</strong> gerado automaticamente para cada pauta importada
            </div>
            <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls,.txt" onChange={onFileChange} style={{ display: 'none' }} />
            <button onClick={() => fileRef.current?.click()} style={{
              width: '100%', padding: '14px', borderRadius: 12, border: '2px dashed #0f766e',
              background: '#f0fdfa', color: '#0f766e', fontSize: 14, fontWeight: 700,
              cursor: 'pointer', marginBottom: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            }}>📂 Selecionar arquivo CSV ou Excel</button>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
              <div style={{ flex: 1, height: 1, background: '#e2e8f0' }} />
              <span style={{ fontSize: 12, color: '#94a3b8', fontWeight: 600 }}>ou cole o conteúdo abaixo</span>
              <div style={{ flex: 1, height: 1, background: '#e2e8f0' }} />
            </div>
            <div className="form-group">
              <textarea className="form-textarea" value={csvTexto}
                onChange={e => { setCsvTexto(e.target.value); setCsvPreview([]); setCsvStatus('') }}
                placeholder={`prefixo;fiscal_login;data_prevista;motivo_auditoria;qtde_cabos_os;latitude;longitude;cidade;bairro;endereco_referencia;data_os;prioridade_execucao\nPI-THE-C001M;gileno.ribeiro;2026-06-19;MATERIAL APLICADO EM CAMPO;22;-5.08947;-42.73958;TERESINA;CENTRO;Rua exemplo;2026-06-18;1`}
                rows={6} style={{ fontFamily: 'monospace', fontSize: 12 }} />
            </div>
            {csvPreview.length > 0 && (
              <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '10px 14px', marginBottom: 14, fontSize: 11 }}>
                <p style={{ fontWeight: 700, color: '#374151', marginBottom: 6 }}>👁️ Preview (primeiras linhas):</p>
                {csvPreview.map((p, i) => (
                  <div key={i} style={{ color: '#475569', marginBottom: 4, lineHeight: 1.5 }}>
                    <strong>{p.prefixo}</strong> · {p.fiscal_login} · {p.data_prevista} · {p.tipo_servico}
                    {p.motivo_auditoria ? ` · 🎯 ${p.motivo_auditoria}` : ''}
                    {p.qtde_cabos_os ? ` · Cabos OS: ${p.qtde_cabos_os}m` : ''}
                    {p.os ? ` · OS:${p.os}` : ''}{p.uc ? ` · UC:${p.uc}` : ''}
                  </div>
                ))}
              </div>
            )}
            {csvStatus && csvStatus !== 'importando' && (
              <div style={{
                marginBottom: 14, padding: '10px 14px', borderRadius: 10, fontSize: 13, fontWeight: 600,
                background: csvStatus.startsWith('✅') ? '#f0fdf4' : '#fef2f2',
                color: csvStatus.startsWith('✅') ? '#15803d' : '#b91c1c',
                border: `1px solid ${csvStatus.startsWith('✅') ? '#86efac' : '#fecaca'}`,
              }}>{csvStatus}</div>
            )}
            <button onClick={importarCsv} disabled={!csvTexto.trim() || csvStatus === 'importando'} style={{
              width: '100%', padding: '14px', borderRadius: 12, border: 'none',
              background: !csvTexto.trim() || csvStatus === 'importando' ? '#94a3b8' : '#0f766e',
              color: '#fff', fontSize: 15, fontWeight: 700, cursor: !csvTexto.trim() ? 'not-allowed' : 'pointer',
            }}>{csvStatus === 'importando' ? '⏳ Importando...' : '📥 Importar Pautas'}</button>
          </div>
        </div>
      )}
    </div>
  )
}
