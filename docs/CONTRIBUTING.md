# Contributing to BeastClaw

Thank you for considering contributing to BeastClaw! This document provides guidelines for contributing to the project.

## Getting Started

1. **Fork the repository** on GitHub
2. **Clone your fork** locally:
   ```bash
   git clone https://github.com/your-username/BeastClaw.git
   cd BeastClaw
   ```
3. **Set up your environment** following the [Developer Setup](README.md#developer-setup) instructions
4. **Create a new branch** for your feature:
   ```bash
   git checkout -b feature-name
   ```

## Development Guidelines

### Code Style
- Follow existing code patterns and conventions
- Use TypeScript for type safety
- Maintain consistent formatting with Prettier/ESLint if configured

### Environment Variables
- **Never commit `.env` files** - they contain sensitive API keys
- Use `.env.github` as a template for setting up your local environment
- Document any new environment variables in `.env.github`

### Testing
- Test your changes locally before submitting
- Ensure the application starts and runs without errors
- Test any new features thoroughly

### Commit Messages
Use clear, descriptive commit messages:
```
feat: add new audit functionality
fix: resolve database connection issue
docs: update installation instructions
```

## Security Guidelines

### API Keys and Secrets
- **Never commit API keys, tokens, or secrets** to the repository
- Use environment variables for all sensitive configuration
- The `.env` file is gitignored by design - keep it that way

### Code Security
- Validate all user inputs
- Use secure coding practices
- Report any security vulnerabilities privately

## Pull Request Process

1. **Ensure your branch is up to date** with the main branch:
   ```bash
   git pull origin main
   ```

2. **Run tests and build** to ensure everything works:
   ```bash
   npm run dev
   npm run build
   ```

3. **Create your pull request** with:
   - Clear title describing the change
   - Detailed description of what was changed and why
   - Screenshots if applicable (for UI changes)

4. **Address review feedback** promptly and thoroughly

## Development Workflow

### Local Development
Your local `.env` file contains your personal API keys and should never be committed. The repository only contains `.env.github` as a template.

### Environment Setup
1. Copy `.env.github` to `.env`
2. Fill in your API keys and configuration
3. Start developing!

### Database
- The SQLite database (`beastclaw.db`) is gitignored
- Each developer has their own local database
- Use `npm run db:init` to set up the database schema

## Reporting Issues

When reporting bugs or issues:

1. **Check existing issues** first to avoid duplicates
2. **Provide detailed information**:
   - Steps to reproduce
   - Expected vs actual behavior
   - Environment details (OS, Node.js version)
   - Error messages and stack traces

3. **Include relevant logs** if applicable

## Feature Requests

For new features:

1. **Create an issue** to discuss the feature first
2. **Provide use cases** and rationale
3. **Consider backward compatibility**
4. **Be open to feedback** and iteration

## Questions and Support

- Use GitHub Issues for bug reports and feature requests
- For general questions, consider creating a discussion
- Be respectful and constructive in all interactions

## Code of Conduct

Please follow these guidelines:
- Be respectful and inclusive
- Provide constructive feedback
- Help others when possible
- Maintain a positive and welcoming environment

## Contact

For questions or concerns about contributing, please open an issue or reach out through GitHub.

---

**Thank you for contributing to BeastClaw!** 🚀