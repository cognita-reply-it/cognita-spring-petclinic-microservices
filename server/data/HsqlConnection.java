import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintWriter;
import java.nio.charset.StandardCharsets;
import java.sql.*;
import java.util.Base64;
import java.util.Locale;
import java.util.Properties;

// JDBC transport only. The Nest clinical services own all SQL and validation.
class HsqlConnection {
    static String encode(String value) {
        return Base64.getEncoder().encodeToString(value.getBytes(StandardCharsets.UTF_8));
    }

    static String decode(String value) {
        return new String(Base64.getDecoder().decode(value), StandardCharsets.UTF_8);
    }

    static void query(PrintWriter out, PreparedStatement statement) throws SQLException {
        try (ResultSet rows = statement.executeQuery()) {
            ResultSetMetaData fields = rows.getMetaData();
            StringBuilder columns = new StringBuilder("columns");
            for (int i = 1; i <= fields.getColumnCount(); i++)
                columns.append('\t').append(encode(fields.getColumnLabel(i).toLowerCase(Locale.ROOT)));
            out.println(columns);
            while (rows.next()) {
                StringBuilder row = new StringBuilder("row");
                for (int i = 1; i <= fields.getColumnCount(); i++) {
                    Object value = rows.getObject(i);
                    row.append('\t');
                    if (value == null) row.append('-');
                    else if (value instanceof Number) row.append('i').append(value);
                    else row.append('s').append(encode(rows.getString(i)));
                }
                out.println(row);
            }
            out.println("end");
        }
    }

    static void run(Connection db, PrintWriter out, String line) throws SQLException {
        String[] parts = line.split("\t", -1);
        boolean reading = parts[0].equals("query");
        boolean insert = !reading && decode(parts[1]).stripLeading().regionMatches(true, 0, "INSERT", 0, 6);
        try (PreparedStatement statement = db.prepareStatement(decode(parts[1]),
                insert ? Statement.RETURN_GENERATED_KEYS : Statement.NO_GENERATED_KEYS)) {
            for (int i = 2; i < parts.length; i++) {
                String token = parts[i];
                switch (token.charAt(0)) {
                    case '-' -> statement.setNull(i - 1, Types.NULL);
                    case 'i' -> statement.setLong(i - 1, Long.parseLong(token.substring(1)));
                    case 's' -> statement.setString(i - 1, decode(token.substring(1)));
                    default -> throw new SQLException("Invalid JDBC parameter", "22023");
                }
            }
            if (reading) {
                query(out, statement);
            } else {
                int count = statement.executeUpdate();
                long id = 0;
                if (insert) {
                    try (ResultSet keys = statement.getGeneratedKeys()) {
                        if (keys.next()) id = keys.getLong(1);
                    }
                }
                out.println("updated\t" + count + "\t" + id);
            }
        }
    }

    public static void main(String[] args) throws Exception {
        var input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        var out = new PrintWriter(System.out, false, StandardCharsets.UTF_8);
        String[] settings = input.readLine().split("\t", -1);
        String url = decode(settings[0]);
        Properties properties = new Properties();
        properties.setProperty("user", decode(settings[1]));
        properties.setProperty("password", decode(settings[2]));
        properties.setProperty("ifexists", "true");
        if (url.startsWith("jdbc:hsqldb:file:")) properties.setProperty("shutdown", "true");
        try {
            Class.forName("org.hsqldb.jdbc.JDBCDriver");
            try (Connection db = DriverManager.getConnection(url, properties)) {
                out.println("ready");
                out.flush();
                String line;
                while ((line = input.readLine()) != null) {
                    try {
                        run(db, out, line);
                    } catch (SQLException error) {
                        out.println("error\t" + error.getSQLState() + "\t" + encode(error.getMessage()));
                    }
                    out.flush();
                }
            }
        } catch (ClassNotFoundException error) {
            out.println("error\tdriver\t" + encode("HSQLDB JDBC driver missing from HSQLDB_JAR"));
        } catch (SQLException error) {
            out.println("error\t" + error.getSQLState() + "\t" + encode("Could not open existing HSQLDB database"));
        }
        out.flush();
    }
}
