PRAGMA journal_mode=off; PRAGMA synchronous=off; PRAGMA foreign_keys=off;
CREATE TABLE names(n INTEGER PRIMARY KEY, v TEXT UNIQUE);
INSERT OR IGNORE INTO names(v) SELECT DISTINCT account_id FROM items UNION SELECT container_id FROM items UNION SELECT sender_subject_id FROM items UNION SELECT sender_name FROM items UNION SELECT subject FROM items WHERE source!='mail';
CREATE TABLE packed(rowid INTEGER PRIMARY KEY, ext TEXT, acc INT, chat INT, parent INT, who INT, name INT, subj INT, created INT, edited INT, flags INT, replies INT, snippet TEXT, reactions TEXT);
INSERT INTO packed SELECT i.rowid, external_id, (SELECT n FROM names WHERE v=account_id),(SELECT n FROM names WHERE v=container_id),(SELECT p.rowid FROM items p WHERE p.id=i.parent_item_id),(SELECT n FROM names WHERE v=sender_subject_id),(SELECT n FROM names WHERE v=sender_name),(SELECT n FROM names WHERE v=subject),created_at,edited_at,flags_mask,reply_count,snippet,nullif(reactions_json,'[]') FROM items i ORDER BY i.rowid;
CREATE UNIQUE INDEX p_id ON packed(chat, ext); CREATE INDEX p_time ON packed(chat, created); CREATE INDEX p_parent ON packed(parent, created) WHERE parent IS NOT NULL; CREATE INDEX p_acc ON packed(acc, created DESC);
SELECT name, round(sum(pgsize)/1048576.0,2) FROM dbstat WHERE name LIKE 'p\_%' ESCAPE '\' OR name IN ('packed','names','sqlite_autoindex_names_1') GROUP BY name;
