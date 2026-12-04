const express = require('express');
const {
    getMovies,
    getMovieGenres,
    getMovieById,
    createMovie,
    updateMovie,
    deleteMovie,
    getTmdbPosters,
} = require('../controllers/movie.controller');
const { getMovieReviews, createMovieReview, updateMovieReview, deleteMovieReview } = require('../controllers/review.controller');
const { verifyToken, requireRole } = require('../middleware/auth');

const router = express.Router();

router.get('/', getMovies);

router.get('/genres', getMovieGenres);
router.get('/tmdb/posters', verifyToken, requireRole('admin'), getTmdbPosters);

router.get('/:id/reviews', getMovieReviews);
router.post('/:id/reviews', verifyToken, createMovieReview);
router.patch('/:id/reviews', verifyToken, updateMovieReview);
router.delete('/:id/reviews', verifyToken, deleteMovieReview);

router.get('/:id', getMovieById);

router.post('/', verifyToken, requireRole('admin'), createMovie);

router.put('/:id', verifyToken, requireRole('admin'), updateMovie);

router.delete('/:id', verifyToken, requireRole('admin'), deleteMovie);

module.exports = router;
