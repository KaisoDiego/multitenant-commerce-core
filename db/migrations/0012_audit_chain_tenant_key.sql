-- Hallazgo A-01 de la auditoría separada de Fase 1 (D-KIT-054), primera parte: clave (tenant_id, id) de la
-- cadena, para que 0013 pueda exigir que un registro de auditoría esté en la cadena de su propio comercio.
-- id ya es único: esta clave no rechaza ninguna fila existente.

ALTER TABLE app.audit_chains ADD CONSTRAINT audit_chains_tenant_chain_key UNIQUE (tenant_id, id);
