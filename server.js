const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const nodemailer = require('nodemailer');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = 'radhyas-super-secret-key-2024'; // Change in production

// Middleware
app.use(helmet());
app.use(cors({
    origin: ['http://localhost:3000', 'http://127.0.0.1:3000']
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.static('public'));
app.use('/uploads', express.static('uploads'));

// Rate limiting
const limiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 100
});
app.use('/api/', limiter);

// SQLite Database
const db = new sqlite3.Database('radhyas.db', (err) => {
    if (err) console.error('Database error:', err);
    else console.log('✅ Connected to SQLite database');
});

// Initialize Database Tables
db.serialize(() => {
    // Products table
    db.run(`CREATE TABLE IF NOT EXISTS products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        price REAL NOT NULL,
        icon TEXT,
        category TEXT,
        image TEXT,
        stock INTEGER DEFAULT 100,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Orders table
    db.run(`CREATE TABLE IF NOT EXISTS orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id TEXT UNIQUE NOT NULL,
        customer_name TEXT,
        customer_email TEXT,
        items TEXT NOT NULL,
        total REAL NOT NULL,
        status TEXT DEFAULT 'pending',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Contacts table
    db.run(`CREATE TABLE IF NOT EXISTS contacts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Users table (for admin/customers)
    db.run(`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        role TEXT DEFAULT 'customer',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
});

// Email Configuration (Gmail - use App Password)
const transporter = nodemailer.createTransporter({
    service: 'gmail',
    auth: {
        user: process.env.EMAIL_USER || 'your-email@gmail.com', // Set in .env
        pass: process.env.EMAIL_PASS || 'your-app-password'     // Gmail App Password
    }
});

// API Routes

// 🛒 Get All Products
app.get('/api/products', (req, res) => {
    db.all('SELECT * FROM products ORDER BY created_at DESC', (err, rows) => {
        if (err) {
            return res.status(500).json({ error: err.message });
        }
        res.json(rows);
    });
});

// 🛒 Add Product (Admin)
app.post('/api/products', (req, res) => {
    const { name, price, icon, category, image, stock } = req.body;
    const sql = `INSERT INTO products (name, price, icon, category, image, stock) 
                 VALUES (?, ?, ?, ?, ?, ?)`;
    db.run(sql, [name, price, icon, category, image, stock || 100], function(err) {
        if (err) {
            return res.status(500).json({ error: err.message });
        }
        res.json({ id: this.lastID, message: 'Product added successfully' });
    });
});

// 📦 Create Order
app.post('/api/orders', (req, res) => {
    const { items, total, customer_name, customer_email } = req.body;
    const orderId = 'RAD' + Date.now() + Math.floor(Math.random() * 1000);
    
    const sql = `INSERT INTO orders (order_id, customer_name, customer_email, items, total) 
                 VALUES (?, ?, ?, ?, ?)`;
    
    db.run(sql, [orderId, customer_name || 'Guest', customer_email || 'guest@example.com', 
                JSON.stringify(items), total], function(err) {
        if (err) {
            return res.status(500).json({ error: err.message });
        }
        
        // Send confirmation email
        sendOrderEmail(customer_email || 'guest@example.com', orderId, items, total);
        
        res.json({ 
            orderId, 
            message: 'Order placed successfully!',
            orderNumber: this.lastID 
        });
    });
});

// 📋 Get Orders (Admin)
app.get('/api/orders', (req, res) => {
    db.all('SELECT * FROM orders ORDER BY created_at DESC LIMIT 50', (err, rows) => {
        if (err) {
            return res.status(500).json({ error: err.message });
        }
        rows.forEach(row => {
            row.items = JSON.parse(row.items);
        });
        res.json(rows);
    });
});

// ✉️ Contact Form
app.post('/api/contact', (req, res) => {
    const { name, email, message } = req.body;
    
    if (!name || !email || !message) {
        return res.status(400).json({ error: 'All fields are required' });
    }

    const sql = `INSERT INTO contacts (name, email, message) VALUES (?, ?, ?)`;
    db.run(sql, [name, email, message], function(err) {
        if (err) {
            return res.status(500).json({ error: err.message });
        }
        
        // Send notification email
        sendContactEmail(name, email, message);
        
        res.json({ 
            message: 'Thank you! We will contact you within 24 hours ✨',
            id: this.lastID 
        });
    });
});

// 👤 User Registration
app.post('/api/register', async (req, res) => {
    const { email, password } = req.body;
    
    try {
        const hashedPassword = await bcrypt.hash(password, 10);
        const sql = `INSERT INTO users (email, password) VALUES (?, ?)`;
        db.run(sql, [email, hashedPassword], function(err) {
            if (err) {
                return res.status(400).json({ error: 'User already exists' });
            }
            const token = jwt.sign({ id: this.lastID, email }, JWT_SECRET);
            res.json({ token, message: 'User registered successfully' });
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// 🔐 User Login
app.post('/api/login', (req, res) => {
    const { email, password } = req.body;
    db.get('SELECT * FROM users WHERE email = ?', [email], async (err, user) => {
        if (err || !user || !(await bcrypt.compare(password, user.password))) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }
        const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET);
        res.json({ token, user: { id: user.id, email: user.email, role: user.role } });
    });
});

// 📊 Admin Dashboard Data
app.get('/api/admin/stats', (req, res) => {
    db.get(`
        SELECT 
            (SELECT COUNT(*) FROM products) as total_products,
            (SELECT COUNT(*) FROM orders) as total_orders,
            (SELECT COUNT(*) FROM contacts) as total_contacts,
            (SELECT SUM(total) FROM orders) as total_revenue
        `, (err, stats) => {
        if (err) {
            return res.status(500).json({ error: err.message });
        }
        res.json(stats);
    });
});

// Email Functions
async function sendOrderEmail(email, orderId, items, total) {
    const mailOptions = {
        from: process.env.EMAIL_USER || 'your-email@gmail.com',
        to: email,
        subject: `Order Confirmation #${orderId} - Radhya's Accessories`,
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                <h2 style="color: #ff6b9d;">✨ Thank you for your order!</h2>
                <p><strong>Order ID:</strong> ${orderId}</p>
                <p><strong>Total:</strong> $${total.toFixed(2)}</p>
                <h3>Your Items:</h3>
                <ul>${items.map(item => `<li>${item.name} x${item.quantity} - $${(item.price * item.quantity).toFixed(2)}</li>`).join('')}</ul>
                <p>We will contact you soon with delivery details! 💖</p>
            </div>
        `
    };
    
    try {
        await transporter.sendMail(mailOptions);
        console.log('✅ Order confirmation email sent');
    } catch (error) {
        console.error('❌ Email error:', error);
    }
}

async function sendContactEmail(name, email, message) {
    const mailOptions = {
        from: process.env.EMAIL_USER || 'your-email@gmail.com',
        to: process.env.EMAIL_USER || 'your-email@gmail.com',
        subject: `New Contact Form Submission - ${name}`,
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                <h2>✨ New Inquiry from ${name}</h2>
                <p><strong>Email:</strong> ${email}</p>
                <p><strong>Message:</strong><br>${message}</p>
            </div>
        `
    };
    
    try {
        await transporter.sendMail(mailOptions);
        console.log('✅ Contact email sent');
    } catch (error) {
        console.error('❌ Email error:', error);
    }
}

// Serve Frontend
app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Seed initial products
db.get('SELECT COUNT(*) as count FROM products', (err, row) => {
    if (row.count === 0) {
        const seedProducts = [
            ['Gold Layered Necklace', 89.99, 'fa-gem', 'necklace'],
            ['Diamond Stud Earrings', 129.99, 'fa-gem', 'earrings'],
            ['Rose Gold Bracelet', 69.99, 'fa-gem', 'bracelet'],
            ['Silver Hoop Earrings', 49.99, 'fa-gem', 'earrings'],
            ['Pearl Choker', 99.99, 'fa-gem', 'necklace'],
            ['Luxury Wrist Watch', 199.99, 'fa-clock', 'watch']
        ];
        
        const stmt = db.prepare('INSERT INTO products (name, price, icon, category) VALUES (?, ?, ?, ?)');
        seedProducts.forEach(product => {
            stmt.run(product);
        });
        stmt.finalize();
        console.log('✅ Seeded initial products');
    }
});

// Start Server
app.listen(PORT, () => {
    console.log(`🚀 Radhya\'s Accessories Backend running on http://localhost:${PORT}`);
    console.log(`📱 Frontend: http://localhost:${PORT}`);
});