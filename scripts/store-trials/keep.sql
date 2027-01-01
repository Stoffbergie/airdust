.mode list
WITH c AS (SELECT i.*, length(b.rich_ir_blob)+length(b.source_raw_blob) bb, (1798675200000-i.created_at)/86400000.0 d FROM items i LEFT JOIN item_blobs b ON b.item_rowid=i.rowid WHERE source IN ('slack','teams','whatsapp'))
SELECT source, count(*) total, sum(d<=91) in_3_months, sum(d<=365) in_1_year, round(sum(length(cast(snippet AS BLOB)))/1048576.0,1) text_mib, round(sum(iif(d<=91,length(cast(snippet AS BLOB)),0))/1048576.0,1) text_3m, round(sum(iif(d<=365,length(cast(snippet AS BLOB)),0))/1048576.0,1) text_1y FROM c GROUP BY source;
