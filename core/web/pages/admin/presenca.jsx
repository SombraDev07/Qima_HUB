// Peças usadas na lista de contas e na tela de atividade de uma pessoa.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../shared/api.js';

export const ORIGEM = { site: 'Site', app: 'App', extensao: 'Extensão QIMA One' };
export const quando = (iso) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export const hora = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

export function haQuanto(iso) {
  const min = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (min < 1) return 'agora há pouco';
  if (min < 60) return `há ${min} min`;
  if (min < 24 * 60) return `há ${Math.floor(min / 60)} h`;
  const dias = Math.floor(min / (24 * 60));
  return `há ${dias} dia${dias > 1 ? 's' : ''}`;
}

/** Busca na abertura e depois a cada minuto (marcado como automático: não conta como uso de quem está olhando). */
export function useAoVivo(caminho) {
  const [estado, setEstado] = useState({ dados: null, erro: '' });
  const buscar = useCallback(async (automatico) => {
    try {
      const dados = await api(caminho, { automatico });
      setEstado({ dados, erro: '' });
    } catch (e) { setEstado((s) => ({ ...s, erro: e.message })); }
  }, [caminho]);
  useEffect(() => {
    buscar(false);
    const t = setInterval(() => { if (!document.hidden) buscar(true); }, 60_000);
    return () => clearInterval(t);
  }, [buscar]);
  return estado;
}

/** Se entrou hoje (e desde que horas). */
export const EntrouHoje = ({ p }) => (p?.hoje
  ? <div className="small adm-hoje">Entrou hoje às {hora(p.hoje)}</div>
  : <div className="muted small">Não entrou hoje</div>);

/** Bolinha verde + onde está (ou há quanto tempo foi a última atividade) + se entrou hoje. */
export function Situacao({ p }) {
  if (!p) return <div className="adm-pres"><div><EntrouHoje /><div className="muted small">Sem registro ainda</div></div></div>;
  return (
    <div className="adm-pres">
      <span className={`adm-ponto ${p.online ? 'on' : ''}`} aria-hidden="true" />
      <div>
        <div className={p.online ? 'adm-online' : ''}>{p.online ? 'Online agora' : haQuanto(p.ultima)}</div>
        <div className="muted small" title={`Última atividade: ${quando(p.ultima)}`}>{ORIGEM[p.origem] || p.origem} · {p.modulo === 'hub' ? 'Início' : p.modulo_titulo}</div>
        <EntrouHoje p={p} />
      </div>
    </div>
  );
}
