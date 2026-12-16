(function attachDbsControlCompanyGroups(root) {
  'use strict';

  function normalize(value) {
    return String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase('pt-BR')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function groupForClient(client) {
    if (!client || typeof client !== 'object') {
      return { key: '__sem_empresa__', label: 'Empresa não identificada', grouped: false };
    }

    const explicit = [
      client.companyGroup, client.company_group, client.grupoEmpresa, client.grupo_empresa,
      client.empresaGrupo, client.empresa_grupo, client.parentCompany, client.parent_company,
      client.groupName, client.group_name
    ].map(value => String(value ?? '').trim()).find(Boolean);

    const name = String(
      client.nomeFantasia || client.nome || client.trade_name ||
      client.razaoSocial || client.legal_name || 'Cliente sem nome'
    ).trim();

    if (explicit) {
      return { key: 'empresa:' + normalize(explicit), label: explicit, grouped: true };
    }

    // Agrupa apenas nomes que identificam explicitamente uma filial/unidade.
    // Ex.: "Drogasmi - Filial 101" e "Ibemec - Unidade Centro".
    const branch = name.match(/^(.+?)\s*[-–—|/·•]\s*(?:filial|unidade|loja|campus|polo|ag[eê]ncia|posto)\b.*$/i);
    if (branch && branch[1].trim()) {
      const label = branch[1].trim();
      return { key: 'empresa:' + normalize(label), label: label, grouped: true };
    }

    const identity = String(client.id ?? '').trim() || normalize(name) || 'sem-identificacao';
    return { key: 'cliente:' + identity, label: name || 'Cliente sem nome', grouped: false };
  }

  root.DbsControlCompanyGroups = Object.freeze({ normalize: normalize, groupForClient: groupForClient });
})(window);
