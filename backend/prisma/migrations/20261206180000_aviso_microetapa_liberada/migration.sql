-- Aviso ao responsável do próximo item do checklist quando o anterior é concluído.
-- Só acrescenta valor ao enum: nada a desfazer num rollback do CD (o código
-- anterior simplesmente não grava este tipo).
ALTER TYPE "TipoNotificacao" ADD VALUE 'MICROETAPA_LIBERADA';
