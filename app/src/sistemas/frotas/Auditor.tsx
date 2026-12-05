// Check-in semanal do auditor: a pessoa que dirige o carro (não o líder) entra com a própria conta e faz,
// toda semana, as fotos do veículo + km + condições. Papel "auditor" no user_modules — ver o pedido que criou
// esta tela. Sem conta de líder envolvida: o dono aqui é o nome em frotas_veiculos.motorista.
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { api } from '../../api/cliente';
import { useTema } from '../../tema';
import { Aviso, Botao, Campo, Carregando, Cartao, Chip, Icone, Segmentos, Tela, Vazio, useAviso } from '../../ui';
import { useAcao, useCarregar } from '../../util/carregar';
import { fmtDataHora } from '../../util/datas';
import type { Config, MeuChecklist, VeiculoAuditor } from './tipos';

const M = '/api/m/frotas';

type Rascunho = { km: string; pneusOk: boolean; segurancaOk: boolean; observacao: string };
const rascunhoDe = (v: VeiculoAuditor): Rascunho => ({
  km: v.checklist?.km != null ? String(v.checklist.km) : '', pneusOk: v.checklist?.pneus_ok ?? true, segurancaOk: v.checklist?.seguranca_ok ?? true, observacao: v.checklist?.observacao ?? '',
});

/** Grade com um quadrado por ângulo: feito (marca) ou pendente (câmera), tocando abre a Camera. */
function FotosGrade({ v, cfg }: { v: VeiculoAuditor; cfg: Config }) {
  const t = useTema();
  const nav = useNavigation<any>();
  const feito = (a: string) => !v.fotos_faltando.includes(a);
  const tirar = (a: string) => nav.navigate('frotas.Camera', {
    veiculoId: v.id, angulo: a, rotulo: [v.modelo, v.placa].filter(Boolean).join(' · ') || 'Veículo',
    destino: `${M}/meu-checklist/${v.id}/fotos`,
  });
  return (
    <View style={{ marginBottom: 16 }}>
      <Text style={{ color: t.texto, fontWeight: '700', marginBottom: 2 }}>1. Fotos do veículo</Text>
      <Text style={{ color: t.suave, fontSize: 12.5, marginBottom: 8 }}>Tire cada foto no ângulo indicado · {v.fotos_angulos} de {v.fotos_total}</Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {cfg.angulos_checklist.map((a) => (
          <Pressavel key={a} rotulo={a} feito={feito(a)} onPress={() => tirar(a)} />
        ))}
      </View>
    </View>
  );
}

function Pressavel({ rotulo, feito, onPress }: { rotulo: string; feito: boolean; onPress: () => void }) {
  const t = useTema();
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <Cartao onPress={onPress} estilo={{ width: '100%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center', padding: 0, borderColor: feito ? t.ok : t.linha, borderStyle: feito ? 'solid' : 'dashed', backgroundColor: feito ? t.okFundo : t.cartao }}>
        <Icone nome={feito ? 'checkmark-circle' : 'camera-outline'} tamanho={20} cor={feito ? t.ok : t.suave} />
      </Cartao>
      <Text numberOfLines={1} style={{ color: t.suave, fontSize: 9.5, marginTop: 3, textAlign: 'center' }}>{rotulo}</Text>
    </View>
  );
}

function VeiculoCard({ v, cfg, aoAtualizar }: { v: VeiculoAuditor; cfg: Config; aoAtualizar: () => void }) {
  const t = useTema();
  const avisar = useAviso();
  const { executar, ocupado } = useAcao();
  const [r, setR] = useState<Rascunho>(() => rascunhoDe(v));
  const [erro, setErro] = useState('');

  const enviar = async () => {
    setErro('');
    if (!/^\d+$/.test(r.km)) { setErro('Informe a quilometragem atual (só números).'); return; }
    const x = await executar(() => api(`${M}/meu-checklist/${v.id}`, { metodo: 'POST', corpo: { km: Number(r.km), pneus_ok: r.pneusOk, seguranca_ok: r.segurancaOk, observacao: r.observacao } }));
    if (!x.ok) { setErro(x.erro); return; }
    avisar('Check-in enviado'); aoAtualizar();
  };

  return (
    <Cartao estilo={{ marginBottom: 14 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14 }}>
        <View>
          <Text style={{ color: t.texto, fontWeight: '900', fontSize: 20, letterSpacing: 1 }}>{v.placa || 'Sem placa'}</Text>
          <Text style={{ color: t.suave, fontSize: 13.5 }}>{v.modelo || v.status_label}</Text>
        </View>
        {v.checklist ? <Chip texto={`Check-in · ${fmtDataHora(v.checklist.created_at)}`} tom="ok" /> : <Chip texto="Pendente esta semana" tom="aviso" />}
      </View>

      <FotosGrade v={v} cfg={cfg} />

      <Campo rotulo="2. Quilometragem atual (km)" value={r.km} onChangeText={(x) => setR({ ...r, km: x.replace(/\D/g, '') })} keyboardType="number-pad" placeholder="Ex.: 45872" />

      <Text style={{ color: t.texto, fontWeight: '700', marginBottom: 2 }}>3. Condições do veículo</Text>
      <Text style={{ color: t.texto, fontSize: 14, marginBottom: 2, marginTop: 10 }}>Os pneus estão em boas condições?</Text>
      <Text style={{ color: t.suave, fontSize: 12, marginBottom: 6 }}>Calibragem, desgaste e estepe</Text>
      <Segmentos valor={r.pneusOk ? 'sim' : 'nao'} aoMudar={(x) => setR({ ...r, pneusOk: x === 'sim' })} opcoes={[{ valor: 'sim', rotulo: 'Sim' }, { valor: 'nao', rotulo: 'Não' }]} />
      <Text style={{ color: t.texto, fontSize: 14, marginBottom: 2 }}>Os itens de segurança estão ok?</Text>
      <Text style={{ color: t.suave, fontSize: 12, marginBottom: 6 }}>Cintos, triângulo, macaco, chave de roda, extintor</Text>
      <Segmentos valor={r.segurancaOk ? 'sim' : 'nao'} aoMudar={(x) => setR({ ...r, segurancaOk: x === 'sim' })} opcoes={[{ valor: 'sim', rotulo: 'Sim' }, { valor: 'nao', rotulo: 'Não' }]} />

      <Campo rotulo="4. Observação (opcional)" value={r.observacao} onChangeText={(x) => setR({ ...r, observacao: x })} multilinha placeholder="Ex.: barulho na suspensão, risco na porta" />

      {!!erro && <Aviso texto={erro} />}
      <Text style={{ color: t.suave, fontSize: 11.5, marginBottom: 10 }}>Data e hora são registradas automaticamente no envio.</Text>
      <Botao titulo={v.checklist ? 'Reenviar check-in' : 'Enviar check-in'} variante="destaque" onPress={enviar} carregando={ocupado} />
    </Cartao>
  );
}

export function Auditor() {
  const nav = useNavigation<any>();
  const { dados, erro, atualizando, recarregar } = useCarregar(() => api<MeuChecklist>(`${M}/meu-checklist`));
  const cfg = useCarregar(() => api<Config>(`${M}/config`));
  useFocusEffect(useCallback(() => { void recarregar(); }, [recarregar]));
  return (
    <Tela titulo="Check-in semanal" subtitulo="Leva poucos minutos: fotos, km e condições do veículo" aoVoltar={() => nav.goBack()} aoAtualizar={recarregar} atualizando={atualizando}>
      {!!erro && <Aviso texto={erro} />}
      {dados === null || !cfg.dados ? <Carregando /> : !dados.veiculos.length ? (
        <Vazio icone="car-outline" titulo="Nenhum veículo em uso no seu nome" texto="Fale com o seu líder se você já deveria ter um veículo." />
      ) : dados.veiculos.map((v) => <VeiculoCard key={v.id} v={v} cfg={cfg.dados!} aoAtualizar={recarregar} />)}
    </Tela>
  );
}
