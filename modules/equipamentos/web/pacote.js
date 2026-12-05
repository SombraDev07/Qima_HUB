// Pacote de termos: gera o termo de cada pessoa com equipamento e baixa todos num PDF só.
export async function baixarPacote(api, corpo) {
  const r = await api.post('/pacote-termos', corpo);
  const a = document.createElement('a');
  a.href = `/api/m/equipamentos/pacote-termos/pdf?ids=${r.termos.map((t) => t.id).join(',')}`;
  a.download = '';
  document.body.appendChild(a);
  a.click();
  a.remove();
  return r;
}

export const avisoPacote = (r) => `${r.termos.length} termo(s) no pacote${r.sem_vinculo ? ` · ${r.sem_vinculo} equipamento(s) sem auditor ficaram de fora` : ''}`;
