use super::Engine;
use sqlparser::{
    dialect::{Dialect, MySqlDialect, PostgreSqlDialect},
    tokenizer::{Token, Tokenizer, Whitespace},
};
use std::{iter::Peekable, vec::IntoIter};

// Parse an intentionally small intersection of SELECT. Emit only checked tokens,
// never the input text. Comments (including executable comments) fail closed.
struct Read<'a> {
    tokens: Peekable<IntoIter<Token>>,
    engine: Engine,
    database: &'a str,
    output: Vec<String>,
}

impl Read<'_> {
    fn take(&mut self, token: Token) -> bool {
        if self.tokens.peek() != Some(&token) {
            return false;
        }
        self.tokens.next();
        self.output.push(token.to_string());
        true
    }

    fn keyword(&mut self, key: &str) -> bool {
        if matches!(self.tokens.peek(), Some(Token::Word(w)) if w.quote_style.is_none() && w.value.eq_ignore_ascii_case(key))
        {
            self.tokens.next();
            self.output.push(key.to_owned());
            true
        } else {
            false
        }
    }

    fn name(&mut self) -> Option<String> {
        let Token::Word(w) = self.tokens.next()? else {
            return None;
        };
        let quote = match self.engine {
            Engine::Postgresql => '"',
            Engine::Mysql => '`',
        };
        if w.quote_style.is_some_and(|q| q != quote)
            || w.value.is_empty()
            || w.value.contains(['\0', '\\'])
        {
            return None;
        }
        let value = if self.engine == Engine::Postgresql && w.quote_style.is_none() {
            w.value.to_ascii_lowercase()
        } else {
            w.value
        };
        self.output.push(format!(
            "{quote}{}{quote}",
            value.replace(quote, &format!("{quote}{quote}"))
        ));
        Some(value)
    }

    fn path(&mut self, table: bool) -> Option<()> {
        let first = self.name()?;
        if self.take(Token::Period) {
            if table && self.engine == Engine::Mysql && first != self.database {
                return None;
            }
            self.name()?;
        }
        Some(())
    }

    fn number(&mut self, integer: bool) -> Option<()> {
        let Token::Number(n, false) = self.tokens.next()? else {
            return None;
        };
        if !n
            .bytes()
            .all(|b| b.is_ascii_digit() || (!integer && b == b'.'))
        {
            return None;
        }
        self.output.push(n);
        Some(())
    }

    fn literal(&mut self) -> Option<()> {
        if self.keyword("NULL") || self.keyword("TRUE") || self.keyword("FALSE") {
            return Some(());
        }
        if let Some(Token::SingleQuotedString(value)) = self.tokens.peek() {
            self.output.push(format!("'{}'", value.replace('\'', "''")));
            self.tokens.next();
            return Some(());
        }
        self.take(Token::Minus);
        self.number(false)
    }

    fn projection(&mut self) -> Option<()> {
        if self.take(Token::Mul) {
            return Some(());
        }
        if self.keyword("COUNT") {
            if !(self.take(Token::LParen) && self.take(Token::Mul) && self.take(Token::RParen)) {
                return None;
            }
        } else if matches!(self.tokens.peek(), Some(Token::Word(w)) if w.quote_style.is_some() || !["NULL","TRUE","FALSE"].contains(&w.value.to_ascii_uppercase().as_str()))
        {
            self.path(false)?;
        } else {
            self.literal()?;
        }
        if self.keyword("AS") {
            self.name()?;
        }
        Some(())
    }

    fn parse(mut self) -> Option<String> {
        self.keyword("SELECT").then_some(())?;
        loop {
            self.projection()?;
            if !self.take(Token::Comma) {
                break;
            }
        }
        if self.keyword("FROM") {
            self.path(true)?;
        }
        if self.keyword("WHERE") {
            loop {
                self.path(false)?;
                if self.keyword("IS") {
                    self.keyword("NOT");
                    self.keyword("NULL").then_some(())?;
                } else {
                    (self.keyword("LIKE")
                        || [
                            Token::Eq,
                            Token::Neq,
                            Token::Gt,
                            Token::Lt,
                            Token::LtEq,
                            Token::GtEq,
                        ]
                        .into_iter()
                        .any(|t| self.take(t)))
                    .then_some(())?;
                    self.literal()?;
                }
                if !self.keyword("AND") && !self.keyword("OR") {
                    break;
                }
            }
        }
        if self.keyword("ORDER") {
            self.keyword("BY").then_some(())?;
            loop {
                self.path(false)?;
                if !self.keyword("ASC") {
                    self.keyword("DESC");
                }
                if !self.take(Token::Comma) {
                    break;
                }
            }
        }
        if self.keyword("LIMIT") {
            self.number(true)?;
            if self.keyword("OFFSET") {
                self.number(true)?;
            }
        } else {
            self.output.push("LIMIT 1001".into());
        }
        if self.tokens.peek() == Some(&Token::SemiColon) {
            self.tokens.next();
        }
        self.tokens.next().is_none().then(|| self.output.join(" "))
    }
}

pub(super) fn select(engine: Engine, database: &str, sql: &str) -> Option<String> {
    if sql.len() > 32768 || sql.contains(['\0', '\\']) {
        return None;
    }
    let dialect: &dyn Dialect = match engine {
        Engine::Postgresql => &PostgreSqlDialect {},
        Engine::Mysql => &MySqlDialect {},
    };
    let tokens = Tokenizer::new(dialect, sql)
        .tokenize()
        .ok()?
        .into_iter()
        .filter(|t| {
            !matches!(
                t,
                Token::Whitespace(Whitespace::Space | Whitespace::Newline | Whitespace::Tab)
            )
        })
        .collect::<Vec<_>>()
        .into_iter()
        .peekable();
    Read {
        tokens,
        engine,
        database,
        output: vec![],
    }
    .parse()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_scripts_side_effects_and_ambiguous_syntax() {
        for engine in [Engine::Mysql, Engine::Postgresql] {
            for sql in [
                "SELECT 1; DELETE FROM t",
                "SELECT 1 FOR UPDATE",
                "SELECT * INTO OUTFILE 'x' FROM t",
                "SELECT 1 /*! INTO OUTFILE 'x' */",
                "SELECT sleep(3)",
                "SELECT nextval('seq')",
                "SELECT * FROM fn()",
                "SELECT @a:=1",
                "SELECT * FROM t WHERE id IN (SELECT 1)",
                "WITH t AS (DELETE FROM x) SELECT * FROM t",
                "SELECT * FROM t ORDER BY pg_sleep(1)",
                "SELECT 1 -- comment",
                "SELECT x FROM t LIMIT 1; SELECT 1",
            ] {
                assert!(select(engine, "db", sql).is_none(), "{sql}");
            }
            for sql in ["select count(*) from t", "SELECT 1;", "SELECT id AS a, amount AS a, NULL FROM orders WHERE id > 3 AND a IS NOT NULL ORDER BY id DESC LIMIT 25 OFFSET 2"] {
                assert!(select(engine,"db",sql).is_some(),"{sql}");
            }
        }
        assert!(select(Engine::Mysql, "db", "SELECT * FROM other.orders").is_none());
        assert_eq!(
            select(
                Engine::Postgresql,
                "db",
                "SELECT 'O''Brien' FROM public.\"My Table\";"
            )
            .unwrap(),
            "SELECT 'O''Brien' FROM \"public\" . \"My Table\" LIMIT 1001"
        );
    }
}
