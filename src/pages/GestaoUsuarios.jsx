import { useState, useEffect } from 'react'
import {
  listarUsuarios, criarUsuario, atualizarUsuario, deletarUsuario, getVersaoApp,
  listarProcessosUsuario, salvarProcessosUsuario, listarTodosProcessosUsuarios,
  listarRegionaisUsuario, salvarRegionaisUsuario,
  resetarSenhaUsuario,
} from '../lib/auth.js'
import { supabase } from '../lib/supabase.js'
import { processoToKey, regionalToKey } from '../components/PainelFiltros.jsx'
import { CarregandoHexagono, CampoSenha } from '../components/Shared.jsx'
// Prestação de Contas — módulo isolado: só essas 2 funções são usadas aqui,
// pra configurar a permissão por usuário (aprovador / acesso ao botão).
// Se o módulo for removido, é só apagar este import e o bloco de UI que o usa.
import { obterPermissaoUsuario as obterPermissaoUsuarioPC, definirPermissaoUsuario as definirPermissaoUsuarioPC } from '../modules/prestacaoContas/lib/prestacaoContas.js'

const PERFIS = ['ADMIN', 'SUPERV. OPERAÇÃO', 'COORD. OPERAÇÃO', 'SUPERV. CAMPO', 'ANALISTA I', 'ANALISTA II', 'ASSISTENTE', 'TÉCNICO SESMT', 'ADMIN SESMT', 'TÉCNICO ALMOXARIFADO', 'ADMIN ALMOXARIFADO']

const PERFIL_CORES = {
  'ADMIN':            { bg: '#fce7f3', color: '#9d174d' },
  'SUPERV. OPERAÇÃO': { bg: '#d1fae5', color: '#065f46' },
  'COORD. OPERAÇÃO':  { bg: '#e0f2fe', color: '#0369a1' },
  'SUPERV. CAMPO':    { bg: '#dbeafe', color: '#1e40af' },
  'ANALISTA I':       { bg: '#fef3c7', color: '#92400e' },
  // ANALISTA II — perfil restrito (acesso de fora, ex: pessoa alocada
  // dentro da Equatorial), por isso ganha uma cor própria em vez de
  // reaproveitar o tom do ANALISTA I.
  'ANALISTA II':      { bg: '#ffedd5', color: '#9a3412' },
  'ASSISTENTE':       { bg: '#f3e8ff', color: '#6b21a8' },
  'TÉCNICO SESMT':    { bg: '#fee2e2', color: '#991b1b' },
  'ADMIN SESMT':      { bg: '#ffe4e6', color: '#9f1239' },
  'TÉCNICO ALMOXARIFADO': { bg: '#e0e7ff', color: '#3730a3' },
  'ADMIN ALMOXARIFADO':   { bg: '#c7d2fe', color: '#312e81' },
}

const TODAS_PERMISSOES = [
  { id: 'estrutura_online_visualizar', label: 'Estrutura Online - visualizar' },
  { id: 'estrutura_online_editar',     label: 'Estrutura Online - editar abas' },
  { id: 'estrutura_online_importar',   label: 'Estrutura Online - importar total' },
  { id: 'estrutura_online_motivos',    label: 'Estrutura Online - botão Motivos (cadastrar/excluir)' },
  { id: 'estrutura_csv_importar',      label: 'Estrutura Operacional - importar via arquivo CSV' },
  { id: 'iniciar_auditoria', label: '📋 Iniciar Auditoria' },
  { id: 'acesso_historico_auditorias', label: '📁 Acesso a Histórico de Auditorias' },
  // Registros Operacionais — agrupadas num card só (ver GrupoPermissao
  // abaixo), senão viram 10 linhas soltas no meio da lista. "Tipos
  // visíveis": sem NENHUMA marcada, o perfil vê todos os tipos
  // (comportamento de sempre). Marcando pelo menos uma, só os tipos
  // marcados aparecem — na lista, no filtro e em "+ Novo Registro
  // Operacional". Usado pra perfis restritos (ex: ANALISTA II).
  { id: 'acesso_registros_operacionais', label: 'Acesso a Registros Operacionais', grupo: 'Registros Operacionais' },
  { id: 'ver_todos_registros_operacionais', label: 'Ver registros de todos (senão, só os seus)', grupo: 'Registros Operacionais' },
  { id: 'registro_tipo_OCORRENCIA',   label: 'Tipo visível: 🔧 Tratamento de Retrabalho', grupo: 'Registros Operacionais' },
  { id: 'registro_tipo_REINCIDENCIA', label: 'Tipo visível: 🔁 Tratamento de Reincidência', grupo: 'Registros Operacionais' },
  { id: 'registro_tipo_OCORRENCIA_GENERICA', label: 'Tipo visível: 📦 Abertura de Ocorrência', grupo: 'Registros Operacionais' },
  { id: 'registro_tipo_ALINHAMENTO',  label: 'Tipo visível: 📋 Alinhamento com Equipe', grupo: 'Registros Operacionais' },
  { id: 'registro_tipo_DS',           label: 'Tipo visível: 🛡️ Diálogo de Segurança', grupo: 'Registros Operacionais' },
  { id: 'registro_tipo_TREINAMENTO',  label: 'Tipo visível: 🎓 Treinamento', grupo: 'Registros Operacionais' },
  { id: 'registro_tipo_FEEDBACK',     label: 'Tipo visível: 💬 Feedback', grupo: 'Registros Operacionais' },
  { id: 'registro_tipo_REUNIAO',      label: 'Tipo visível: 📊 Reunião de Resultado', grupo: 'Registros Operacionais' },
  { id: 'registro_tipo_DISCIPLINAR',  label: 'Tipo visível: ⚠️ Medida Disciplinar', grupo: 'Registros Operacionais' },
  { id: 'auditoria_avulsa_com_pauta', label: 'Auditoria - permitir avulsa com pauta pendente' },
  { id: 'dashboard',        label: '📊 Dashboard / Ranking'   },
  { id: 'indisponibilidade', label: '🚫 Registrar Indisponibilidade' },
  { id: 'dashboard_indisponibilidade', label: '📈 Dashboard Indisponibilidade' },
  { id: 'alertas_tma',      label: '⏱️ Alertas TMA - acompanhamento e respostas' },
  { id: 'rotinas_administrativas', label: '🗓️ Rotinas Administrativas' },
  { id: 'rotinas_configurar',      label: '🛠️ Rotinas — configurar modelos' },
  { id: 'rotinas_dashboard',       label: '📊 Rotinas — acompanhamento geral' },
  { id: 'rotinas_ver_todas',     label: '👥 Rotinas — ver rotinas de todos' },
  { id: 'tratar_nc',        label: '🛠️ Tratamento de Não Conformidades' },
  { id: 'ver_todas_pendencias_nc', label: '👥 Tratamento de Não Conformidades - ver pendências de todos (senão, só as suas)' },
  { id: 'fiscais_campo',    label: '📍 Supervisores em Campo'       },
  { id: 'fiscais_campo_bases', label: 'Supervisores em Campo - gerenciar bases operacionais (raio)' },
  { id: 'metas',            label: '🎯 Metas por Supervisor de Campo'       },
  { id: 'feedbacks',        label: '💬 Feedbacks em PDF'       },
  { id: 'relat_equipe',     label: '🚗 Relatório por Equipe'   },
  { id: 'pauta',            label: '📋 Pauta de Fiscalização'  },
  { id: 'pauta_criar',      label: 'Pauta - criar pauta manual' },
  { id: 'pauta_importar_csv', label: 'Pauta - importar CSV/Excel' },
  { id: 'pauta_editar_reprogramar', label: 'Pauta - editar/reprogramar data e dados' },
  { id: 'pauta_cancelar',   label: 'Pauta - cancelar pauta' },
  { id: 'pauta_excluir',    label: 'Pauta - excluir pauta concluida/cancelada' },
  { id: 'pauta_ver_futuras', label: 'Pauta - visualizar pautas futuras (planejamento)' },
  { id: 'pauta_cadastrar_motivos', label: 'Pauta - cadastrar motivos de auditoria' },
  { id: 'gestao_usuarios',  label: '👥 Gestão de Usuários'     },
  { id: 'importar_equipes', label: '📥 Estrutura Operacional - acesso geral (Home)' },
  { id: 'historico_ver_todas',     label: '📂 Histórico — ver todas as auditorias' },
  { id: 'historico_reabrir',       label: '🔓 Histórico — reabrir auditorias'      },
  { id: 'acesso_todos_processos',  label: '🌐 Acesso a TODOS os processos (ignora segregação por estrutura)' },
  { id: 'prestacao_contas_enviar',    label: '💰 Prestação de Contas - enviar' },
  { id: 'prestacao_contas_receber',   label: '💰 Prestação de Contas - receber e aprovar/rejeitar' },
  { id: 'prestacao_contas_ver_todas', label: '💰 Prestação de Contas - ver todas (financeiro/admin)' },
  { id: 'prestacao_contas_configurar', label: '💰 Prestação de Contas - configurar padrões (classificação/comprovante)' },
  { id: 'prestacao_contas_fechar', label: '💰 Prestação de Contas - fechar prestação de contas do período (financeiro)' },
  { id: 'reabrir_frequencia', label: '🔓 Frequência de Pessoal - reabrir registro (Presente/Ausente)' },
  { id: 'frequencia_lote_siga', label: '🤖 Frequência de Pessoal - justificativa em lote via SIGA' },
  { id: 'desfazer_indisponibilidade', label: '🔓 Indisponibilidade Prefixo - desfazer registro' },
  { id: 'editar_motivo_indisponibilidade', label: '✏️ Dashboard Indisponibilidade - editar motivo (aba Extrato)' },
  { id: 'cadastrar_motivos_registros', label: '📝 Registros Operacionais - cadastrar motivos' },
  { id: 'importar_ocorrencias_lote', label: '📥 Abertura de Ocorrência - importar em lote (planilha)' },
  { id: 'sesmt_acesso', label: '🦺 Ações SESMT - acesso ao módulo' },
  { id: 'sesmt_gerenciar_pessoas', label: '👥 Ações SESMT - gerenciar Lista de Pessoas' },
  { id: 'sesmt_cadastrar_motivos', label: '⚙️ Ações SESMT - cadastrar motivos' },
]

const FORM_VAZIO = {
  nome: '', login: '', senha: '', matricula: '',
  perfil: 'SUPERV. CAMPO', base_regiao: 'Todas', status: 'ATIVO',
  tem_meta: false,
}

// Formata data/hora do último login
function formatarUltimoLogin(iso) {
  if (!iso) return null
  const d = new Date(iso)
  const hoje = new Date()
  const ontem = new Date(); ontem.setDate(hoje.getDate() - 1)
  const mesmodia = (a, b) => a.toDateString() === b.toDateString()
  const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  if (mesmodia(d, hoje))  return `hoje às ${hora}`
  if (mesmodia(d, ontem)) return `ontem às ${hora}`
  return d.toLocaleDateString('pt-BR') + ' ' + hora
}

// ─── Linha de uma permissão (toggle) — usada solta e dentro de um GrupoPermissao ───
function LinhaPermissao({ p, ativo, onToggle, indentada }) {
  return (
    <div onClick={onToggle} style={{
      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
      padding: indentada ? '10px 12px' : '12px 14px', borderRadius: 10, cursor: 'pointer',
      background: ativo ? '#f5f3ff' : '#f8fafc',
      border: `1.5px solid ${ativo ? '#7c3aed' : '#e2e8f0'}`,
      transition: 'all 0.2s',
    }}>
      <span style={{ fontSize: indentada ? 13 : 14, fontWeight: 600, color: ativo ? '#4c1d95' : '#64748b' }}>
        {p.label}
      </span>
      <div style={{
        width: indentada ? 38 : 44, height: indentada ? 21 : 24, borderRadius: 12,
        background: ativo ? '#7c3aed' : '#cbd5e1',
        position: 'relative', transition: 'background 0.2s', flexShrink: 0,
      }}>
        <div style={{
          position: 'absolute', top: 3,
          left: ativo ? (indentada ? 20 : 23) : 3,
          width: indentada ? 15 : 18, height: indentada ? 15 : 18, borderRadius: '50%',
          background: '#fff', transition: 'left 0.2s',
          boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
        }} />
      </div>
    </div>
  )
}

// ─── Grupo de permissões relacionadas, num card colapsável só ──────────────
// Em vez de várias linhas soltas no meio da lista (ex: as 10 de Registros
// Operacionais), fica um card fechado e pequeno por padrão — só expande se
// a pessoa quiser mexer em algum item do grupo.
function GrupoPermissao({ nome, itens, ativos, onToggle }) {
  const [aberto, setAberto] = useState(false)
  const qtdAtivas = itens.filter(p => ativos.includes(p.id)).length
  return (
    <div style={{
      borderRadius: 10, border: `1.5px solid ${qtdAtivas > 0 ? '#7c3aed' : '#e2e8f0'}`,
      background: qtdAtivas > 0 ? '#f5f3ff' : '#f8fafc', overflow: 'hidden',
    }}>
      <div onClick={() => setAberto(a => !a)} style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        padding: '12px 14px', cursor: 'pointer',
      }}>
        <span style={{ fontSize: 14, fontWeight: 700, color: qtdAtivas > 0 ? '#4c1d95' : '#64748b' }}>
          📝 {nome}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {qtdAtivas > 0 && (
            <span style={{ fontSize: 11, fontWeight: 700, color: '#7c3aed', background: '#ede9fe', padding: '2px 8px', borderRadius: 20 }}>
              {qtdAtivas}/{itens.length} ativas
            </span>
          )}
          <span style={{ fontSize: 13, color: '#94a3b8' }}>{aberto ? '▾' : '▸'}</span>
        </div>
      </div>
      {aberto && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '0 10px 10px' }}>
          {itens.map(p => (
            <LinhaPermissao key={p.id} p={p} ativo={ativos.includes(p.id)} onToggle={() => onToggle(p.id)} indentada />
          ))}
        </div>
      )}
    </div>
  )
}

export default function GestaoUsuarios({ usuarioLogado, onVoltar }) {
  const [usuarios,    setUsuarios]    = useState([])
  const [loading,     setLoading]     = useState(true)
  const [modal,       setModal]       = useState(false)
  const [editando,    setEditando]    = useState(null)
  const [formData,    setFormData]    = useState(FORM_VAZIO)
  const [salvando,    setSalvando]    = useState(false)
  const [erro,        setErro]        = useState('')
  const [abaAtiva,    setAbaAtiva]    = useState('usuarios')
  const [versaoSistema, setVersaoSistema] = useState('')
  const [senhaGerada, setSenhaGerada] = useState(null) // { usuario, senha } — resultado do reset, mostrado uma vez
  const [resetando,   setResetando]   = useState(false)

  // Permissões
  const [permissoes,       setPermissoes]       = useState({}) // { perfil: [permissao,...] }
  const [loadingPerms,     setLoadingPerms]     = useState(false)
  const [salvandoPerms,    setSalvandoPerms]    = useState(false)
  const [msgPerms,         setMsgPerms]         = useState('')
  const [perfilSelecionado, setPerfilSelecionado] = useState('SUPERV. CAMPO')

  // Processos distintos da estrutura_equipes (pra gerar toggles dinâmicos)
  const [processosDisponiveis, setProcessosDisponiveis] = useState([]) // [{ label, key }]
  const [regionaisDisponiveis, setRegionaisDisponiveis] = useState([]) // [{ label, key }]

  // Filtro da lista de usuários por processo — { usuario_id: [processo_chave,...] },
  // carregado 1x (1 query pra todo mundo, ver listarTodosProcessosUsuarios em
  // auth.js) em vez de uma chamada por usuário.
  const [processosPorUsuario, setProcessosPorUsuario] = useState({})
  const [filtroProcesso,      setFiltroProcesso]      = useState(null) // null = todos

  // Processos atribuídos ao usuário atual no modal (granularidade individual)
  const [processosUsuario, setProcessosUsuario] = useState([])
  const [regionaisUsuario, setRegionaisUsuario] = useState([])

  // Prestação de Contas — permissão por usuário (módulo isolado)
  const [pcAprovador,   setPcAprovador]   = useState(false)
  const [pcAcessoBotao, setPcAcessoBotao] = useState(null) // null | true | false

  const carregar = async () => {
    setLoading(true)
    try { setUsuarios(await listarUsuarios()) }
    catch (e) { setErro(e.message) }
    finally { setLoading(false) }
  }

  const carregarVersaoSistema = () => {
    // Versão atual vem do build (package.json via Vite), não do banco
    setVersaoSistema(getVersaoApp())
  }

  const carregarPermissoes = async () => {
    setLoadingPerms(true)
    try {
      // ─── Permissões cadastradas por perfil ───
      const { data } = await supabase.from('perfis_permissoes').select('*')
      const mapa = {}
      PERFIS.forEach(p => { mapa[p] = [] })
      ;(data || []).forEach(r => {
        if (!mapa[r.perfil]) mapa[r.perfil] = []
        mapa[r.perfil].push(r.permissao)
      })
      setPermissoes(mapa)
    } finally {
      setLoadingPerms(false)
    }
  }

  // Carrega processos distintos da estrutura_equipes (pra os toggles dinâmicos
  // tanto da aba "Permissões por Perfil" quanto do modal de editar usuário)
  const carregarProcessosDisponiveis = async () => {
    try {
      const { data } = await supabase.from('estrutura_equipes')
        .select('processo_equipe')
      const set = new Set()
      ;(data || []).forEach(r => {
        const p = (r.processo_equipe || '').trim()
        if (p) set.add(p)
      })
      const lista = [...set].sort().map(label => ({
        label, key: processoToKey(label),
      })).filter(p => p.key)
      setProcessosDisponiveis(lista)
    } catch (e) {
      console.warn('Erro carregando processos:', e.message)
    }
  }

  const carregarRegionaisDisponiveis = async () => {
    try {
      const { data } = await supabase.from('estrutura_equipes')
        .select('regional')
      const set = new Set()
      ;(data || []).forEach(r => {
        const p = (r.regional || '').trim()
        if (p) set.add(p)
      })
      const lista = [...set].sort().map(label => ({
        label, key: regionalToKey(label),
      })).filter(p => p.key)
      setRegionaisDisponiveis(lista)
    } catch (e) {
      console.warn('Erro carregando regionais:', e.message)
    }
  }

  const carregarProcessosPorUsuario = async () => {
    try { setProcessosPorUsuario(await listarTodosProcessosUsuarios()) }
    catch (e) { console.warn('Erro carregando processos por usuário:', e.message) }
  }

  useEffect(() => { carregar(); carregarVersaoSistema(); carregarProcessosDisponiveis(); carregarRegionaisDisponiveis(); carregarProcessosPorUsuario() }, [])
  useEffect(() => { if (abaAtiva === 'permissoes') carregarPermissoes() }, [abaAtiva])

  const abrirNovo   = () => {
    setEditando(null); setFormData(FORM_VAZIO); setErro('')
    setProcessosUsuario([])
    setRegionaisUsuario([])
    setPcAprovador(false)
    setPcAcessoBotao(null)
    setModal(true)
  }
  const abrirEditar = async u  => {
    setEditando(u); setFormData({ ...u, senha: '' }); setErro('')
    // Carrega os processos atribuídos a esse usuário
    try {
      const procs = await listarProcessosUsuario(u.id)
      setProcessosUsuario(procs)
    } catch (e) {
      console.warn('Erro carregando processos do usuário:', e.message)
      setProcessosUsuario([])
    }
    // Prestação de Contas — permissão por usuário (módulo isolado)
    try {
      const permPC = await obterPermissaoUsuarioPC(u.id)
      setPcAprovador(!!permPC.aprovador)
      setPcAcessoBotao(permPC.acesso_botao)
    } catch (e) {
      console.warn('Erro carregando permissão de Prestação de Contas:', e.message)
      setPcAprovador(false)
      setPcAcessoBotao(null)
    }
    try {
      const regs = await listarRegionaisUsuario(u.id)
      setRegionaisUsuario(regs)
    } catch (e) {
      console.warn('Erro carregando regionais do usuário:', e.message)
      setRegionaisUsuario([])
    }
    setModal(true)
  }
  const fechar      = () => { setModal(false); setErro(''); setProcessosUsuario([]); setRegionaisUsuario([]); setPcAprovador(false); setPcAcessoBotao(null) }
  const upd         = (k, v) => setFormData(f => ({ ...f, [k]: v }))

  const toggleProcessoUsuario = chave => {
    setProcessosUsuario(prev =>
      prev.includes(chave) ? prev.filter(p => p !== chave) : [...prev, chave]
    )
  }

  const toggleRegionalUsuario = chave => {
    setRegionaisUsuario(prev =>
      prev.includes(chave) ? prev.filter(p => p !== chave) : [...prev, chave]
    )
  }

  const salvar = async () => {
    if (!formData.nome || !formData.login) { setErro('Nome e login são obrigatórios.'); return }
    if (!editando && !formData.senha) { setErro('Senha obrigatória para novo usuário.'); return }
    setSalvando(true); setErro('')
    try {
      const payload = { ...formData }
      if (!payload.senha) delete payload.senha
      // Não sobrescreve campos de monitoramento ao editar
      delete payload.versao_app
      delete payload.ultimo_login

      let usuarioSalvo
      if (editando) usuarioSalvo = await atualizarUsuario(editando.id, payload)
      else          usuarioSalvo = await criarUsuario(payload)

      console.log('💾 Usuário salvo:', usuarioSalvo?.id, '— processos/regionais a salvar:', processosUsuario, regionaisUsuario)

      if (usuarioSalvo?.id) {
        await salvarProcessosUsuario(usuarioSalvo.id, processosUsuario)
        await salvarRegionaisUsuario(usuarioSalvo.id, regionaisUsuario)
        await definirPermissaoUsuarioPC(usuarioSalvo.id, { aprovador: pcAprovador, acessoBotao: pcAcessoBotao })
        console.log('✅ Processos salvos com sucesso pro usuário', usuarioSalvo.id)
      }

      await carregar(); await carregarProcessosPorUsuario(); fechar()
    } catch (e) {
      console.error('❌ Erro ao salvar:', e)
      setErro(e.message || String(e))
    }
    finally { setSalvando(false) }
  }

  const alternarStatus = async u => {
    const ciclo = { 'ATIVO': 'RESERVA', 'RESERVA': 'INATIVO', 'INATIVO': 'ATIVO' }
    const novoStatus = ciclo[u.status] || 'ATIVO'
    try { await atualizarUsuario(u.id, { status: novoStatus }); await carregar() }
    catch (e) { alert(e.message) }
  }

  const resetarSenha = async u => {
    if (!window.confirm(`Resetar a senha de ${u.nome}?\n\nUma senha temporária será gerada e ele(a) vai precisar trocá-la no próximo login.`)) return
    setResetando(true)
    try {
      const senha = await resetarSenhaUsuario(u.id)
      setSenhaGerada({ usuario: u, senha })
      await carregar()
    } catch (e) {
      alert(e.message)
    } finally {
      setResetando(false)
    }
  }

  const excluir = async u => {
    if (u.id === usuarioLogado.id) { alert('Você não pode excluir seu próprio usuário.'); return }
    if (!window.confirm(`Excluir ${u.nome}?`)) return
    try { await deletarUsuario(u.id); await carregar() }
    catch (e) { alert(e.message) }
  }

  const togglePermissao = (perfil, permissao) => {
    setPermissoes(prev => {
      const atual = prev[perfil] || []
      const nova  = atual.includes(permissao)
        ? atual.filter(p => p !== permissao)
        : [...atual, permissao]
      return { ...prev, [perfil]: nova }
    })
  }

  const salvarPermissoes = async () => {
    setSalvandoPerms(true)
    setMsgPerms('')
    try {
      // Deleta todas as permissões do perfil selecionado
      await supabase.from('perfis_permissoes').delete().eq('perfil', perfilSelecionado)

      // Reinsere as selecionadas
      const perms = (permissoes[perfilSelecionado] || [])
      if (perms.length > 0) {
        await supabase.from('perfis_permissoes').insert(
          perms.map(p => ({ perfil: perfilSelecionado, permissao: p }))
        )
      }

      setMsgPerms('✅ Permissões salvas!')
      setTimeout(() => setMsgPerms(''), 3000)
    } catch (e) {
      setMsgPerms('❌ Erro: ' + e.message)
    } finally {
      setSalvandoPerms(false)
    }
  }

  const statusCor = s => ({
    'ATIVO':   { bg: '#dcfce7', color: '#15803d', label: '✅ ATIVO'    },
    'RESERVA': { bg: '#fef3c7', color: '#92400e', label: '🟡 RESERVA'  },
    'INATIVO': { bg: '#fee2e2', color: '#dc2626', label: '⭕ INATIVO'  },
  }[s] || { bg: '#f1f5f9', color: '#374151', label: s })

  // Status de versão do usuário comparado com a versão atual do sistema
  const versaoStatus = u => {
    if (!u.versao_app) return { bg: '#f1f5f9', color: '#94a3b8', label: '— nunca logou', atualizado: null }
    if (!versaoSistema) return { bg: '#e0e7ff', color: '#3730a3', label: `v${u.versao_app}`, atualizado: null }
    if (u.versao_app === versaoSistema) return { bg: '#dcfce7', color: '#15803d', label: `✅ v${u.versao_app}`, atualizado: true }
    return { bg: '#fef3c7', color: '#b45309', label: `⚠️ v${u.versao_app}`, atualizado: false }
  }

  // Filtro por processo (chips abaixo das abas) — usa a mesma lista
  // processosDisponiveis dos toggles do modal de edição, cruzada com
  // processosPorUsuario (ver carregarProcessosPorUsuario). Sem filtro
  // selecionado, mostra todo mundo igual sempre mostrou.
  const usuariosFiltrados = filtroProcesso
    ? usuarios.filter(u => (processosPorUsuario[u.id] || []).includes(filtroProcesso))
    : usuarios

  const ativos   = usuariosFiltrados.filter(u => u.status === 'ATIVO').length
  const reservas = usuariosFiltrados.filter(u => u.status === 'RESERVA').length
  // Quantos ativos estão desatualizados
  const desatualizados = usuariosFiltrados.filter(u => u.status === 'ATIVO' && u.versao_app && versaoSistema && u.versao_app !== versaoSistema).length

  return (
    <div style={{ minHeight: '100vh', background: '#f0f4f8' }}>

      {/* Header */}
      <div style={{ background: '#7c3aed', padding: 'calc(18px + env(safe-area-inset-top)) 20px 18px', color: '#fff' }}>
        <div style={{ maxWidth: 800, margin: '0 auto' }}>
          <button onClick={onVoltar} style={{
            background: 'rgba(255,255,255,0.2)', border: 'none', color: '#fff',
            padding: '10px 16px', borderRadius: 8, fontSize: 13, cursor: 'pointer', marginBottom: 14,
          }}>← Voltar para Home</button>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <h1 style={{ fontSize: 20, fontWeight: 800 }}>👥 Gestão de Usuários</h1>
              <p style={{ fontSize: 12, opacity: 0.75, marginTop: 3 }}>
                Administrador: {usuarioLogado.nome}
                {versaoSistema && <> · Sistema: <strong>v{versaoSistema}</strong></>}
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {[
                { label: 'Total',   val: usuariosFiltrados.length },
                { label: 'Ativos',  val: ativos          },
                { label: 'Reserva', val: reservas         },
              ].map(t => (
                <div key={t.label} style={{ background: 'rgba(255,255,255,0.15)', borderRadius: 10, padding: '8px 12px', textAlign: 'center' }}>
                  <div style={{ fontSize: 18, fontWeight: 800 }}>{t.val}</div>
                  <div style={{ fontSize: 10, opacity: 0.8 }}>{t.label}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div style={{ maxWidth: 800, margin: '0 auto', padding: '16px 16px 80px' }}>

        {/* ABAS */}
        <div style={{ display: 'flex', marginBottom: 16, background: '#fff', borderRadius: 12, border: '1px solid #e2e8f0', overflow: 'hidden' }}>
          {[
            { id: 'usuarios',    label: '👥 Usuários'           },
            { id: 'permissoes',  label: '🔐 Permissões por Perfil' },
          ].map(a => (
            <button key={a.id} onClick={() => setAbaAtiva(a.id)} style={{
              flex: 1, padding: '13px', border: 'none', cursor: 'pointer',
              fontSize: 13, fontWeight: 700,
              background: abaAtiva === a.id ? '#7c3aed' : '#fff',
              color:      abaAtiva === a.id ? '#fff'    : '#64748b',
              transition: 'all 0.2s',
            }}>{a.label}</button>
          ))}
        </div>

        {/* ===== ABA USUÁRIOS ===== */}
        {abaAtiva === 'usuarios' && (
          <>
            {/* Filtro por processo — chips, igual aos toggles do modal de
                editar usuário (processosDisponiveis). "Todos" limpa o
                filtro; clicar de novo no processo já selecionado também
                limpa. Os contadores (Total/Ativos/Reserva) acima já
                refletem só o grupo filtrado. */}
            {processosDisponiveis.length > 0 && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
                <button onClick={() => setFiltroProcesso(null)} style={{
                  padding: '7px 14px', borderRadius: 20, border: 'none', cursor: 'pointer',
                  fontSize: 12, fontWeight: 700,
                  background: !filtroProcesso ? '#7c3aed' : '#f1f5f9',
                  color:      !filtroProcesso ? '#fff'    : '#64748b',
                }}>Todos</button>
                {processosDisponiveis.map(p => (
                  <button key={p.key}
                    onClick={() => setFiltroProcesso(f => f === p.key ? null : p.key)}
                    style={{
                      padding: '7px 14px', borderRadius: 20, border: 'none', cursor: 'pointer',
                      fontSize: 12, fontWeight: 700,
                      background: filtroProcesso === p.key ? '#7c3aed' : '#f1f5f9',
                      color:      filtroProcesso === p.key ? '#fff'    : '#64748b',
                    }}>⚙️ {p.label}</button>
                ))}
              </div>
            )}

            {/* Banner de desatualizados */}
            {desatualizados > 0 && (
              <div style={{ background: '#fffbeb', border: '1.5px solid #fcd34d', borderRadius: 12, padding: '12px 16px', marginBottom: 14 }}>
                <p style={{ fontSize: 13, fontWeight: 700, color: '#b45309', margin: 0 }}>
                  ⚠️ {desatualizados} usuário(s) ativo(s) estão em versão desatualizada
                </p>
                <p style={{ fontSize: 12, color: '#92400e', margin: '4px 0 0' }}>
                  Peça para saírem e logarem novamente para atualizar para a v{versaoSistema}.
                </p>
              </div>
            )}

            <button onClick={abrirNovo} style={{
              display: 'flex', alignItems: 'center', gap: 8,
              background: '#7c3aed', color: '#fff', border: 'none',
              padding: '12px 20px', borderRadius: 12, fontSize: 14, fontWeight: 700,
              cursor: 'pointer', marginBottom: 18,
            }}>+ Novo Usuário</button>

            {loading ? (
              <CarregandoHexagono />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {usuariosFiltrados.length === 0 && (
                  <p style={{ textAlign: 'center', color: '#94a3b8', padding: '30px 0', fontSize: 13 }}>
                    Nenhum usuário com esse processo marcado.
                  </p>
                )}
                {usuariosFiltrados.map(u => {
                  const pc = PERFIL_CORES[u.perfil] || { bg: '#f1f5f9', color: '#374151' }
                  const sc = statusCor(u.status)
                  const vs = versaoStatus(u)
                  const ultimoLogin = formatarUltimoLogin(u.ultimo_login)
                  return (
                    <div key={u.id} style={{
                      background: '#fff', borderRadius: 14,
                      border: `1.5px solid ${u.status === 'ATIVO' ? '#e2e8f0' : u.status === 'RESERVA' ? '#fcd34d' : '#fecaca'}`,
                      padding: '14px 16px',
                      opacity: u.status === 'INATIVO' ? 0.6 : 1,
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                        <div style={{ flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                            <span style={{ fontSize: 14, fontWeight: 700, color: '#1e293b' }}>{u.nome}</span>
                            <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: pc.bg, color: pc.color }}>
                              {u.perfil}
                            </span>
                            <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: sc.bg, color: sc.color }}>
                              {sc.label}
                            </span>
                            {/* Badge de versão */}
                            {u.perfil !== 'ADMIN' && (
                              <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: vs.bg, color: vs.color }}>
                                {vs.label}
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: 12, color: '#64748b' }}>
                            Login: <strong>{u.login}</strong>
                            {u.matricula && <> · Matrícula: <strong>{u.matricula}</strong></>}
                            {' '}· Base: {u.base_regiao}
                          </div>
                          {ultimoLogin && (
                            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 3 }}>
                              🕐 Último acesso: {ultimoLogin}
                            </div>
                          )}
                        </div>
                        <div style={{ display: 'flex', gap: 6, marginLeft: 10 }}>
                          <button onClick={() => abrirEditar(u)} style={{
                            width: 34, height: 34, borderRadius: 8, border: 'none',
                            background: '#fef3c7', color: '#92400e', cursor: 'pointer', fontSize: 15,
                          }}>✏️</button>
                          <button onClick={() => resetarSenha(u)} disabled={resetando} style={{
                            width: 34, height: 34, borderRadius: 8, border: 'none',
                            background: '#eff6ff', color: '#1d4ed8', cursor: resetando ? 'not-allowed' : 'pointer', fontSize: 15,
                            opacity: resetando ? 0.6 : 1,
                          }}>🔑</button>
                          <button onClick={() => alternarStatus(u)} style={{
                            width: 34, height: 34, borderRadius: 8, border: 'none',
                            background: u.status === 'ATIVO' ? '#fef3c7' : u.status === 'RESERVA' ? '#fee2e2' : '#dcfce7',
                            cursor: 'pointer', fontSize: 15,
                          }}>
                            {u.status === 'ATIVO' ? '🟡' : u.status === 'RESERVA' ? '🔴' : '🟢'}
                          </button>
                          {u.id !== usuarioLogado.id && (
                            <button onClick={() => excluir(u)} style={{
                              width: 34, height: 34, borderRadius: 8, border: 'none',
                              background: '#f1f5f9', color: '#7c3aed', cursor: 'pointer', fontSize: 15,
                            }}>🗑️</button>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </>
        )}

        {/* ===== ABA PERMISSÕES ===== */}
        {abaAtiva === 'permissoes' && (
          <>
            <div style={{ background: '#fff', borderRadius: 14, border: '1px solid #e2e8f0', padding: '16px', marginBottom: 16 }}>
              <p style={{ fontSize: 12, fontWeight: 700, color: '#64748b', marginBottom: 12, textTransform: 'uppercase', letterSpacing: 0.8 }}>
                Selecione o perfil para editar
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {PERFIS.filter(p => p !== 'ADMIN').map(p => {
                  const cor = PERFIL_CORES[p] || { bg: '#f1f5f9', color: '#374151' }
                  return (
                    <button key={p} onClick={() => setPerfilSelecionado(p)} style={{
                      padding: '8px 16px', borderRadius: 20, border: 'none', cursor: 'pointer',
                      fontSize: 12, fontWeight: 700,
                      background: perfilSelecionado === p ? cor.color : cor.bg,
                      color:      perfilSelecionado === p ? '#fff'     : cor.color,
                      transition: 'all 0.2s',
                    }}>{p}</button>
                  )
                })}
              </div>
            </div>

            {loadingPerms ? (
              <CarregandoHexagono />
            ) : (
              <div style={{ background: '#fff', borderRadius: 14, border: '1.5px solid #7c3aed', padding: '16px', marginBottom: 16 }}>
                <p style={{ fontSize: 13, fontWeight: 800, color: '#4c1d95', marginBottom: 16 }}>
                  🔐 Permissões — <span style={{ color: '#7c3aed' }}>{perfilSelecionado}</span>
                </p>
                <p style={{ fontSize: 11, color: '#64748b', marginBottom: 14 }}>
                  ⚠️ ADMIN sempre tem acesso total e não aparece aqui.
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {(() => {
                    const ativos = permissoes[perfilSelecionado] || []
                    const gruposVistos = new Set()
                    return TODAS_PERMISSOES.map(p => {
                      if (p.grupo) {
                        if (gruposVistos.has(p.grupo)) return null
                        gruposVistos.add(p.grupo)
                        const itensGrupo = TODAS_PERMISSOES.filter(x => x.grupo === p.grupo)
                        return (
                          <GrupoPermissao key={p.grupo} nome={p.grupo} itens={itensGrupo}
                            ativos={ativos} onToggle={id => togglePermissao(perfilSelecionado, id)} />
                        )
                      }
                      return (
                        <LinhaPermissao key={p.id} p={p} ativo={ativos.includes(p.id)}
                          onToggle={() => togglePermissao(perfilSelecionado, p.id)} />
                      )
                    })
                  })()}
                </div>

                {/* ─── Aviso sobre processos agora serem por USUÁRIO ─── */}
                <div style={{
                  marginTop: 22, padding: '14px', borderRadius: 10,
                  background: '#fef3c7', border: '1px solid #fcd34d',
                }}>
                  <p style={{ fontSize: 12, fontWeight: 700, color: '#92400e', marginBottom: 4 }}>
                    💡 Acesso a processos é configurado POR USUÁRIO
                  </p>
                  <p style={{ fontSize: 11, color: '#78350f', lineHeight: 1.5 }}>
                    Os processos da estrutura (CORTE, LIGAÇÃO NOVA, EMERGENCIAL...) são liberados
                    individualmente no <strong>cadastro de cada usuário</strong> — assim Joselito
                    (Comercial) e Fulano (Emergencial) podem ter o mesmo perfil sem se misturar.
                    <br /><br />
                    Use o botão <strong>✏️ Editar</strong> em cada usuário pra configurar.
                  </p>
                </div>

                {msgPerms && (
                  <p style={{ marginTop: 14, fontSize: 13, fontWeight: 700, color: msgPerms.startsWith('✅') ? '#15803d' : '#dc2626' }}>
                    {msgPerms}
                  </p>
                )}

                <button onClick={salvarPermissoes} disabled={salvandoPerms} style={{
                  marginTop: 16, width: '100%', padding: '13px', borderRadius: 10, border: 'none',
                  background: salvandoPerms ? '#64748b' : '#7c3aed',
                  color: '#fff', fontSize: 14, fontWeight: 700, cursor: 'pointer',
                }}>
                  {salvandoPerms ? '⏳ Salvando...' : '💾 Salvar Permissões'}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Modal usuário */}
      {modal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: '#fff', borderRadius: '20px 20px 0 0', padding: '24px 20px 40px', width: '100%', maxWidth: 480, maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 20 }}>
              <h3 style={{ fontSize: 17, fontWeight: 700 }}>{editando ? '✏️ Editar Usuário' : '+ Novo Usuário'}</h3>
              <button onClick={fechar} style={{ background: 'none', border: 'none', fontSize: 22, cursor: 'pointer', color: '#64748b' }}>×</button>
            </div>

            <div className="form-group">
              <label className="form-label">Nome completo *</label>
              <input className="form-input" value={formData.nome} onChange={e => upd('nome', e.target.value)} placeholder="Nome completo" />
            </div>
            <div className="form-group">
              <label className="form-label">Login *</label>
              <input className="form-input" value={formData.login} onChange={e => upd('login', e.target.value.toLowerCase())} placeholder="nome.sobrenome" />
            </div>
            <div className="form-group">
              <label className="form-label">Matrícula</label>
              <input className="form-input" value={formData.matricula || ''} onChange={e => upd('matricula', e.target.value)} placeholder="Ex: 12345" />
            </div>
            <CampoSenha
              label={`Senha ${editando ? '(deixe vazio para manter)' : '*'}`}
              value={formData.senha} onChange={v => upd('senha', v)}
            />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div className="form-group">
                <label className="form-label">Perfil</label>
                <select className="form-input" value={formData.perfil} onChange={e => upd('perfil', e.target.value)}>
                  {PERFIS.map(p => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Status</label>
                <select className="form-input" value={formData.status} onChange={e => upd('status', e.target.value)}>
                  <option value="ATIVO">ATIVO</option>
                  <option value="RESERVA">RESERVA</option>
                  <option value="INATIVO">INATIVO</option>
                </select>
              </div>
            </div>
            <div className="form-group">
              <label className="form-label">Base / Região</label>
              <input className="form-input" value={formData.base_regiao} onChange={e => upd('base_regiao', e.target.value)} placeholder="Ex: Teresina, Todas..." />
            </div>

            {/* ─── Toggle: tem meta ─── */}
            <div
              onClick={() => upd('tem_meta', !formData.tem_meta)}
              style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                padding: '12px 14px', borderRadius: 10, cursor: 'pointer', marginBottom: 16,
                background: formData.tem_meta ? '#f0fdf4' : '#f8fafc',
                border: `1.5px solid ${formData.tem_meta ? '#86efac' : '#e2e8f0'}`,
                transition: 'all 0.2s',
              }}>
              <div>
                <p style={{ fontSize: 13, fontWeight: 700, color: formData.tem_meta ? '#15803d' : '#64748b', margin: 0 }}>
                  🎯 Aparece em Metas por Fiscal
                </p>
                <p style={{ fontSize: 11, color: formData.tem_meta ? '#15803d' : '#94a3b8', margin: '2px 0 0', opacity: 0.8 }}>
                  {formData.tem_meta ? 'Este usuário recebe meta mensal' : 'Este usuário não recebe meta'}
                </p>
              </div>
              <div style={{
                width: 44, height: 24, borderRadius: 12,
                background: formData.tem_meta ? '#10b981' : '#cbd5e1',
                position: 'relative', transition: 'background 0.2s', flexShrink: 0,
              }}>
                <div style={{
                  position: 'absolute', top: 3,
                  left: formData.tem_meta ? 23 : 3,
                  width: 18, height: 18, borderRadius: '50%',
                  background: '#fff', transition: 'left 0.2s',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                }} />
              </div>
            </div>

            {/* ─── Prestação de Contas — permissão por usuário (módulo isolado) ─── */}
            <div style={{ background: '#fffbeb', border: '1.5px solid #fde68a', borderRadius: 12, padding: '14px', marginBottom: 16 }}>
              <p style={{ fontSize: 13, fontWeight: 800, color: '#92400e', marginBottom: 10 }}>
                💰 Prestação de Contas
              </p>

              <div
                onClick={() => setPcAprovador(!pcAprovador)}
                style={{
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                  padding: '10px 12px', borderRadius: 10, cursor: 'pointer', marginBottom: 12,
                  background: pcAprovador ? '#fff' : '#fffdf5',
                  border: `1.5px solid ${pcAprovador ? '#d97706' : '#fde68a'}`,
                }}>
                <div>
                  <p style={{ fontSize: 12.5, fontWeight: 700, color: pcAprovador ? '#92400e' : '#a16207', margin: 0 }}>
                    É aprovador
                  </p>
                  <p style={{ fontSize: 11, color: '#a16207', margin: '2px 0 0', opacity: 0.85 }}>
                    {pcAprovador ? 'Aparece em "Enviar para" e pode aprovar/rejeitar' : 'Não aparece em "Enviar para"'}
                  </p>
                </div>
                <div style={{ width: 40, height: 22, borderRadius: 11, background: pcAprovador ? '#d97706' : '#e2e8f0', position: 'relative', flexShrink: 0 }}>
                  <div style={{ position: 'absolute', top: 2, left: pcAprovador ? 20 : 2, width: 18, height: 18, borderRadius: '50%', background: '#fff', transition: 'left 0.2s', boxShadow: '0 1px 3px rgba(0,0,0,0.2)' }} />
                </div>
              </div>

              <label className="form-label">Acesso ao botão "Prestação de Contas"</label>
              <select
                className="form-input"
                value={pcAcessoBotao === null ? 'padrao' : pcAcessoBotao ? 'permitir' : 'bloquear'}
                onChange={e => {
                  const v = e.target.value
                  setPcAcessoBotao(v === 'padrao' ? null : v === 'permitir')
                }}
              >
                <option value="padrao">Padrão (segue a permissão do perfil)</option>
                <option value="permitir">Sempre permitir</option>
                <option value="bloquear">Sempre bloquear</option>
              </select>
              <p style={{ fontSize: 11, color: '#a16207', marginTop: 6 }}>
                Essa escolha vale mais que a permissão do perfil — se marcar "permitir" ou "bloquear",
                é isso que vale pra este usuário, mesmo que o perfil dele diga outra coisa.
              </p>
            </div>

            {/* ─── Processos da Estrutura que o usuário pode ver ─── */}
            {processosDisponiveis.length > 0 && (
              <div style={{
                background: '#f5f3ff', border: '1.5px solid #c4b5fd',
                borderRadius: 12, padding: '14px', marginBottom: 16,
              }}>
                <p style={{ fontSize: 13, fontWeight: 800, color: '#4c1d95', marginBottom: 4 }}>
                  🌐 Processos que este usuário pode ver
                </p>
                <p style={{ fontSize: 11, color: '#6b21a8', marginBottom: 12, lineHeight: 1.5 }}>
                  Marque os processos da estrutura que este usuário específico pode acessar.
                  Os processos marcados somam aos prefixos da hierarquia natural do usuário.
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {processosDisponiveis.map(proc => {
                    const ativo = processosUsuario.includes(proc.key)
                    return (
                      <div key={proc.key} onClick={() => toggleProcessoUsuario(proc.key)} style={{
                        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                        padding: '10px 12px', borderRadius: 8, cursor: 'pointer',
                        background: ativo ? '#ecfdf5' : '#fff',
                        border: `1.5px solid ${ativo ? '#10b981' : '#e2e8f0'}`,
                        transition: 'all 0.2s',
                      }}>
                        <span style={{ fontSize: 13, fontWeight: 700, color: ativo ? '#065f46' : '#64748b' }}>
                          ⚙️ {proc.label}
                        </span>
                        <div style={{
                          width: 40, height: 22, borderRadius: 11,
                          background: ativo ? '#10b981' : '#cbd5e1',
                          position: 'relative', transition: 'background 0.2s',
                        }}>
                          <div style={{
                            position: 'absolute', top: 3,
                            left: ativo ? 21 : 3,
                            width: 16, height: 16, borderRadius: '50%',
                            background: '#fff', transition: 'left 0.2s',
                            boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                          }} />
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* ─── Regionais da Estrutura que o usuário pode ver ─── */}
            {regionaisDisponiveis.length > 0 && (
              <div style={{
                background: '#eff6ff', border: '1.5px solid #93c5fd',
                borderRadius: 12, padding: '14px', marginBottom: 16,
              }}>
                <p style={{ fontSize: 13, fontWeight: 800, color: '#1e3a8a', marginBottom: 4 }}>
                  🌎 Regionais que este usuário pode ver
                </p>
                <p style={{ fontSize: 11, color: '#1d4ed8', marginBottom: 12, lineHeight: 1.5 }}>
                  Marque as regionais da estrutura que este usuário pode acessar.
                  Quando houver regional marcada, ela limita a hierarquia natural e os processos liberados.
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {regionaisDisponiveis.map(reg => {
                    const ativo = regionaisUsuario.includes(reg.key)
                    return (
                      <div key={reg.key} onClick={() => toggleRegionalUsuario(reg.key)} style={{
                        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                        padding: '10px 12px', borderRadius: 8, cursor: 'pointer',
                        background: ativo ? '#ecfeff' : '#fff',
                        border: `1.5px solid ${ativo ? '#0891b2' : '#e2e8f0'}`,
                        transition: 'all 0.2s',
                      }}>
                        <span style={{ fontSize: 13, fontWeight: 700, color: ativo ? '#155e75' : '#64748b' }}>
                          📍 {reg.label}
                        </span>
                        <div style={{
                          width: 40, height: 22, borderRadius: 11,
                          background: ativo ? '#0891b2' : '#cbd5e1',
                          position: 'relative', transition: 'background 0.2s',
                        }}>
                          <div style={{
                            position: 'absolute', top: 3,
                            left: ativo ? 21 : 3,
                            width: 16, height: 16, borderRadius: '50%',
                            background: '#fff', transition: 'left 0.2s',
                            boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                          }} />
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {erro && (
              <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: '10px 14px', fontSize: 13, color: '#b91c1c', marginBottom: 14 }}>
                ❌ {erro}
              </div>
            )}
            <button className="btn-primary" onClick={salvar} disabled={salvando} style={{ background: salvando ? '#64748b' : '#7c3aed' }}>
              {salvando ? '⏳ Salvando...' : '💾 Salvar'}
            </button>
          </div>
        </div>
      )}

      {/* Resultado do reset de senha — senha temporária mostrada uma única vez */}
      {senhaGerada && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 24 }}>
          <div style={{ background: '#fff', borderRadius: 16, padding: '26px 24px', width: '100%', maxWidth: 340, boxShadow: '0 20px 50px rgba(0,0,0,0.3)' }}>
            <p style={{ fontSize: 16, fontWeight: 800, color: '#15803d', margin: '0 0 8px' }}>✅ Senha redefinida</p>
            <p style={{ fontSize: 13, color: '#475569', lineHeight: 1.5, margin: '0 0 16px' }}>
              Uma senha temporária foi gerada para <strong>{senhaGerada.usuario.nome}</strong>. Compartilhe com ele(a) — no próximo login, o sistema vai pedir pra criar uma senha nova.
            </p>
            <div style={{ background: '#f0fdf4', border: '1.5px dashed #86efac', borderRadius: 10, padding: 14, textAlign: 'center', marginBottom: 16 }}>
              <p style={{ fontSize: 10, fontWeight: 700, color: '#15803d', textTransform: 'uppercase', letterSpacing: 0.5, margin: '0 0 4px' }}>Senha temporária</p>
              <p style={{ fontSize: 20, fontWeight: 800, color: '#14532d', fontFamily: "'Courier New', monospace", letterSpacing: 1, margin: 0 }}>{senhaGerada.senha}</p>
            </div>
            <button onClick={() => {
              if (navigator.clipboard) navigator.clipboard.writeText(senhaGerada.senha).catch(() => {})
            }} style={{ display: 'block', width: '100%', padding: 12, background: '#f0fdf4', color: '#15803d', border: '1px solid #86efac', borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: 'pointer', marginBottom: 10 }}>
              📋 Copiar Senha
            </button>
            <button onClick={() => setSenhaGerada(null)} style={{ display: 'block', width: '100%', padding: 12, background: '#1e3a5f', color: '#fff', border: 'none', borderRadius: 10, fontSize: 14, fontWeight: 700, cursor: 'pointer' }}>
              Concluir
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
