// Pacote de termos: gera o termo de cada pessoa com equipamento e baixa todos num PDF só.
export async function baixarPacote(api, corpo, rota = '/pacote-termos') {
  const r = await api.post(rota, corpo);
  const a = document.createElement('a');
  a.href = `/api/m/equipamentos/pacote-termos/pdf?ids=${r.termos.map((t) => t.id).join(',')}`;
  a.download = '';
  document.body.appendChild(a);
  a.click();
  a.remove();
  return r;
}

export const avisoPacote = (r) => (r.termos.length === 1 ? `Termo ${r.termos[0].numero} de ${r.termos[0].nome} baixado` : `${r.termos.length} termos baixados num PDF só`);
