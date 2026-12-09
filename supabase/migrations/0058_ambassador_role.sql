-- 0058: ambassadors get their own role. A new enum value cannot be used in the same migration that adds it, so this file does nothing else.
alter type app_role add value if not exists 'ambassador';
