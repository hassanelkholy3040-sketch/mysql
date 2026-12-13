-- Run as root AFTER starting the server once (tables must exist)
CREATE USER IF NOT EXISTS 'store_manager'@'localhost' IDENTIFIED BY 'ChangeMe_123!';

-- 14
GRANT SELECT, INSERT, UPDATE ON retail_store.* TO 'store_manager'@'localhost';
-- 15
REVOKE UPDATE ON retail_store.* FROM 'store_manager'@'localhost';
-- 16
GRANT DELETE ON retail_store.Sales TO 'store_manager'@'localhost';

SHOW GRANTS FOR 'store_manager'@'localhost';
